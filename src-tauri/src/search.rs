// searching the web for the assistant, so any model that can use tools can look something up, one running
// on this computer too. nothing is asked until the person turns web search on in the panel and the model
// asks for it, and only the words searched for are sent
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

// results asked for, and the most characters kept of each and of them all, a small model has little room
const RESULTS: usize = 6;
const EACH: usize = 1800;
const ALL: usize = 9000;

pub const PROVIDERS: [&str; 3] = ["exa", "tavily", "searxng"];

pub struct Search {
    pub provider: String,
    // where a searxng of one's own answers
    pub url: String,
    pub key: Option<String>,
}

struct Found {
    title: String,
    url: String,
    text: String,
}

fn clip(text: &str, most: usize) -> String {
    let text = text.trim();
    match text.char_indices().nth(most) {
        Some((end, _)) => format!("{}…", text[..end].trim_end()),
        None => text.to_string(),
    }
}

fn written(results: Vec<Found>) -> String {
    if results.is_empty() {
        return "Nothing was found.".into();
    }
    let parts: Vec<String> = results
        .into_iter()
        .take(RESULTS)
        .map(|found| {
            format!(
                "{}\n{}\n{}",
                found.title.trim(),
                found.url,
                clip(&found.text, EACH)
            )
        })
        .collect();
    clip(&parts.join("\n\n---\n\n"), ALL)
}

// tavily and searxng give a title, an address and a few lines, exa the parts that match best
fn found_in(body: &Value) -> Vec<Found> {
    body["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let url = item["url"].as_str()?.to_string();
            let highlights: Vec<&str> = item["highlights"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            Some(Found {
                title: item["title"].as_str().unwrap_or(&url).to_string(),
                text: if highlights.is_empty() {
                    item["content"].as_str().unwrap_or_default().to_string()
                } else {
                    highlights.join("\n…\n")
                },
                url,
            })
        })
        .collect()
}

// exa's endpoint without a key answers as an mcp server does, one event with the results as text
fn keyless_answer(body: &str) -> Result<String, String> {
    let message = body
        .lines()
        .filter_map(|line| line.strip_prefix("data:"))
        .chain(std::iter::once(body))
        .find_map(|part| serde_json::from_str::<Value>(part.trim()).ok())
        .ok_or("Exa sent back something that could not be read.")?;
    let text = message["result"]["content"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|part| part["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n");
    if let Some(error) = message["error"]["message"].as_str() {
        return Err(format!("Exa could not search: {}", clip(error, 300)));
    }
    if message["result"]["isError"].as_bool() == Some(true) {
        return Err(format!("Exa could not search: {}", clip(&text, 300)));
    }
    if text.trim().is_empty() {
        return Ok("Nothing was found.".into());
    }
    let parts: Vec<String> = text
        .split("\n---\n")
        .take(RESULTS)
        .map(|part| clip(part, EACH))
        .collect();
    Ok(clip(&parts.join("\n\n---\n\n"), ALL))
}

fn status_error(provider: &str, status: u16) -> String {
    let name = name_of(provider);
    match (provider, status) {
        ("searxng", 403) => "SearXNG refused to answer in JSON. Add json to the formats under search in its settings.yml.".into(),
        ("searxng", 404) => "There is no SearXNG at the address in Settings.".into(),
        (_, 401) => format!("{name} did not accept the API key in Settings."),
        ("exa", 402) | ("tavily", 432 | 433) => {
            format!("The {name} plan of this API key has no searches left.")
        }
        (_, 429) => format!("{name} was asked too often for now, try again in a moment."),
        _ => format!("{name} returned an error ({status})."),
    }
}

fn name_of(provider: &str) -> &'static str {
    match provider {
        "tavily" => "Tavily",
        "searxng" => "SearXNG",
        _ => "Exa",
    }
}

// the search address of a searxng, from where it was said to be with or without /search
pub fn searxng_url(url: &str) -> Option<reqwest::Url> {
    let url = url.trim();
    if url.is_empty() {
        return None;
    }
    let whole = if url.contains("://") {
        url.to_string()
    } else {
        format!("http://{url}")
    };
    let mut url = reqwest::Url::parse(&whole).ok()?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return None;
    }
    let path = url.path().trim_end_matches('/').to_string();
    let path = path.strip_suffix("/search").unwrap_or(&path);
    url.set_path(&format!("{path}/search"));
    url.set_query(None);
    url.set_fragment(None);
    Some(url)
}

fn client(only_v4: bool) -> reqwest::Client {
    let builder = reqwest::Client::builder()
        .user_agent(concat!("Morrow/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(45));
    // exa answers without a key over ipv4 only
    let builder = if only_v4 {
        builder.local_address(IpAddr::V4(Ipv4Addr::UNSPECIFIED))
    } else {
        builder
    };
    builder.build().unwrap_or_default()
}

pub async fn run(search: &Search, query: &str) -> Result<String, String> {
    let query = clip(query, 400);
    if query.is_empty() {
        return Err("There was nothing to search for.".into());
    }
    let provider = search.provider.as_str();
    let keyless = provider == "exa" && search.key.is_none();
    let http = client(keyless);
    let request = match (provider, search.key.as_deref()) {
        ("tavily", None) => return Err("Add a Tavily API key in Settings first.".into()),
        ("tavily", Some(key)) => http
            .post("https://api.tavily.com/search")
            .bearer_auth(key)
            .json(&json!({ "query": query, "max_results": RESULTS })),
        ("searxng", _) => {
            let url = searxng_url(&search.url)
                .ok_or("Add the address of your SearXNG in Settings first.")?;
            http.get(url)
                .query(&[("q", query.as_str()), ("format", "json")])
        }
        (_, Some(key)) => http
            .post("https://api.exa.ai/search")
            .header("x-api-key", key)
            .json(
                &json!({ "query": query, "numResults": RESULTS, "contents": { "highlights": true } }),
            ),
        (_, None) => http
            .post("https://mcp.exa.ai/mcp")
            .header("accept", "application/json, text/event-stream")
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "web_search_exa",
                    "arguments": { "query": query, "objective": query, "numResults": RESULTS },
                },
            })),
    };
    let response = request.send().await.map_err(|error| {
        if provider == "searxng" {
            "Could not reach the SearXNG at the address in Settings.".to_string()
        } else if error.is_timeout() {
            format!("{} took too long to answer.", name_of(provider))
        } else {
            format!("Could not reach {}. Are you online?", name_of(provider))
        }
    })?;
    let status = response.status();
    if !status.is_success() {
        return Err(status_error(provider, status.as_u16()));
    }
    let body = response
        .text()
        .await
        .map_err(|_| format!("{} stopped before it had answered.", name_of(provider)))?;
    if keyless {
        return keyless_answer(&body);
    }
    let body: Value = serde_json::from_str(&body).map_err(|_| {
        format!(
            "{} sent back something that could not be read.",
            name_of(provider)
        )
    })?;
    Ok(written(found_in(&body)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn results_are_written_as_a_title_an_address_and_words() {
        let tavily = json!({ "results": [
            { "title": "One", "url": "https://a.example", "content": " First " },
            { "url": "https://b.example", "content": "Second" },
            { "title": "No address" },
        ] });
        assert_eq!(
            written(found_in(&tavily)),
            "One\nhttps://a.example\nFirst\n\n---\n\nhttps://b.example\nhttps://b.example\nSecond"
        );
        let exa = json!({ "results": [
            { "title": "One", "url": "https://a.example", "highlights": ["x", "y"] },
        ] });
        assert_eq!(written(found_in(&exa)), "One\nhttps://a.example\nx\n…\ny");
        assert_eq!(written(found_in(&json!({}))), "Nothing was found.");
    }

    #[test]
    fn long_results_are_cut_between_letters() {
        let long = json!({ "results": [
            { "title": "One", "url": "https://a.example", "content": "é".repeat(5000) },
        ] });
        let text = written(found_in(&long));
        assert!(text.ends_with('…'));
        assert_eq!(text.matches('é').count(), EACH);
    }

    #[test]
    fn the_answer_without_a_key_is_read_from_an_event_or_plain_json() {
        let body = r#"{"result":{"content":[{"type":"text","text":"Title: A\nURL: https://a.example\n\n---\n\nTitle: B"}]},"jsonrpc":"2.0","id":1}"#;
        let read = "Title: A\nURL: https://a.example\n\n---\n\nTitle: B";
        assert_eq!(keyless_answer(body).unwrap(), read);
        assert_eq!(
            keyless_answer(&format!("event: message\ndata: {body}\n\n")).unwrap(),
            read
        );
        let failed = r#"{"error":{"code":-32000,"message":"slow down"}}"#;
        assert!(keyless_answer(failed).unwrap_err().contains("slow down"));
        assert!(keyless_answer("<html>").is_err());
    }

    #[test]
    fn a_searxng_is_found_however_its_address_is_written() {
        for (given, wanted) in [
            ("localhost:8080", "http://localhost:8080/search"),
            ("https://s.example/", "https://s.example/search"),
            ("https://s.example/search?q=x", "https://s.example/search"),
            ("https://e.example/searx", "https://e.example/searx/search"),
        ] {
            assert_eq!(searxng_url(given).unwrap().as_str(), wanted);
        }
        assert!(searxng_url("").is_none());
        assert!(searxng_url("file:///etc/passwd").is_none());
    }
}
