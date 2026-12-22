// the optional assistant: off until someone adds their own key. the key stays in this process and the
// system keychain, the page only ever sees the conversation
use crate::{paths, search};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tokio::sync::oneshot;

const MAX_TOKENS: u64 = 16000;
// pictures sent with one message, and times a paused turn is carried on
const MAX_IMAGES: usize = 8;
const MAX_PAUSES: usize = 5;
const ANTHROPIC: &str = "https://api.anthropic.com/v1";
const KEYCHAIN_SERVICE: &str = "Morrow";
const KEYCHAIN_USER: &str = "assistant";
// how the web is searched when nothing else was picked: the model's own search, or exa for those without one
const SEARCH_AUTO: &str = "auto";

struct Provider {
    id: &'static str,
    label: &'static str,
    // an openai compatible endpoint, empty for claude which has its own api
    base_url: &'static str,
    needs_key: bool,
    default_model: &'static str,
    key_url: &'static str,
}

const PROVIDERS: [Provider; 7] = [
    Provider {
        id: "anthropic",
        label: "Claude",
        base_url: "",
        needs_key: true,
        default_model: "claude-opus-5-5",
        key_url: "https://console.anthropic.com/settings/keys",
    },
    Provider {
        id: "openai",
        label: "ChatGPT",
        base_url: "https://api.openai.com/v1",
        needs_key: true,
        default_model: "",
        key_url: "https://platform.openai.com/api-keys",
    },
    Provider {
        id: "gemini",
        label: "Gemini",
        base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
        needs_key: true,
        default_model: "",
        key_url: "https://aistudio.google.com/apikey",
    },
    Provider {
        id: "openrouter",
        label: "OpenRouter",
        base_url: "https://openrouter.ai/api/v1",
        needs_key: true,
        default_model: "",
        key_url: "https://openrouter.ai/keys",
    },
    Provider {
        id: "groq",
        label: "Groq",
        base_url: "https://api.groq.com/openai/v1",
        needs_key: true,
        default_model: "",
        key_url: "https://console.groq.com/keys",
    },
    Provider {
        id: "opencode",
        label: "OpenCode",
        base_url: "https://opencode.ai/inference/openai/v1",
        needs_key: true,
        default_model: "",
        key_url: "https://opencode.ai/console",
    },
    Provider {
        id: "custom",
        label: "Other",
        base_url: "http://localhost:11434/v1",
        needs_key: false,
        default_model: "",
        key_url: "",
    },
];

fn provider_of(id: &str) -> &'static Provider {
    PROVIDERS
        .iter()
        .find(|provider| provider.id == id)
        .unwrap_or(&PROVIDERS[0])
}

#[derive(Clone)]
struct Stored {
    provider: String,
    model: String,
    base_url: String,
    search: String,
    search_url: String,
}

struct State {
    stored: Option<Stored>,
    // the key read from the keychain, or the only copy when there is no keychain
    key: Option<Option<String>>,
    keychain: Option<bool>,
    // the keys for searching the web, by who does it
    search_keys: Option<HashMap<String, Option<String>>>,
}

static STATE: Mutex<State> = Mutex::new(State {
    stored: None,
    key: None,
    keychain: None,
    search_keys: None,
});
static RUNNING: Mutex<Option<HashMap<String, oneshot::Sender<()>>>> = Mutex::new(None);

fn settings_file() -> PathBuf {
    paths::data_dir().join("assistant.json")
}

// the key lives in the system keychain on a computer
#[cfg(desktop)]
mod keychain {
    use super::{KEYCHAIN_SERVICE, KEYCHAIN_USER};

    fn entry(user: &str) -> Option<keyring::Entry> {
        keyring::Entry::new(KEYCHAIN_SERVICE, user).ok()
    }

    // a keychain counts when it answers, even to say there is no key in it yet
    pub fn works() -> bool {
        entry(KEYCHAIN_USER).is_some_and(|entry| {
            matches!(entry.get_password(), Ok(_) | Err(keyring::Error::NoEntry))
        })
    }

    pub fn read(user: &str) -> Option<String> {
        entry(user).and_then(|entry| entry.get_password().ok())
    }

    pub fn write(user: &str, key: Option<&str>) {
        if let Some(entry) = entry(user) {
            let _ = match key {
                Some(key) => entry.set_password(key),
                None => entry.delete_credential(),
            };
        }
    }
}

// a phone keeps it in the app's own storage, which no other app can read
#[cfg(mobile)]
mod keychain {
    // the model's key was here before the others were
    fn file(user: &str) -> std::path::PathBuf {
        crate::paths::data_dir().join(format!("{user}-key"))
    }

    pub fn works() -> bool {
        true
    }

    pub fn read(user: &str) -> Option<String> {
        std::fs::read_to_string(file(user))
            .ok()
            .filter(|key| !key.is_empty())
    }

    pub fn write(user: &str, key: Option<&str>) {
        let _ = match key {
            Some(key) => crate::paths::write_atomic_plain(&file(user), key.as_bytes()),
            None => std::fs::remove_file(file(user)),
        };
    }
}

fn keychain_works(state: &mut State) -> bool {
    *state.keychain.get_or_insert_with(keychain::works)
}

fn search_provider(id: &str) -> String {
    search::PROVIDERS
        .iter()
        .find(|known| **known == id)
        .unwrap_or(&SEARCH_AUTO)
        .to_string()
}

// who answers a search, and so whose key is asked for: exa when nothing was picked
fn searched_by(stored: &Stored) -> &str {
    if stored.search == SEARCH_AUTO {
        "exa"
    } else {
        &stored.search
    }
}

fn search_key(state: &mut State, provider: &str) -> Option<String> {
    // a searxng of one's own has no key
    if provider == "searxng" {
        return None;
    }
    if let Some(key) = state
        .search_keys
        .as_ref()
        .and_then(|keys| keys.get(provider))
    {
        return key.clone();
    }
    let key = if keychain_works(state) {
        keychain::read(&format!("{KEYCHAIN_USER}-{provider}"))
    } else {
        None
    };
    state
        .search_keys
        .get_or_insert_with(HashMap::new)
        .insert(provider.to_string(), key.clone());
    key
}

fn set_search_key(state: &mut State, provider: &str, key: Option<String>) {
    if keychain_works(state) {
        keychain::write(&format!("{KEYCHAIN_USER}-{provider}"), key.as_deref());
    }
    state
        .search_keys
        .get_or_insert_with(HashMap::new)
        .insert(provider.to_string(), key);
}

fn load(state: &mut State) -> Stored {
    if let Some(stored) = &state.stored {
        return stored.clone();
    }
    let raw = paths::read_json(&settings_file()).unwrap_or(Value::Null);
    let provider = provider_of(raw["provider"].as_str().unwrap_or("anthropic"));
    let stored = Stored {
        provider: provider.id.to_string(),
        model: raw["model"]
            .as_str()
            .unwrap_or(provider.default_model)
            .to_string(),
        base_url: raw["baseUrl"]
            .as_str()
            .unwrap_or(provider.base_url)
            .to_string(),
        search: search_provider(raw["search"].as_str().unwrap_or_default()),
        search_url: raw["searchUrl"].as_str().unwrap_or_default().to_string(),
    };
    state.stored = Some(stored.clone());
    stored
}

fn save(state: &mut State, stored: Stored) -> Result<(), String> {
    let body = serde_json::to_vec_pretty(&json!({
        "provider": stored.provider,
        "model": stored.model,
        "baseUrl": stored.base_url,
        "search": stored.search,
        "searchUrl": stored.search_url,
    }))
    .map_err(|error| error.to_string())?;
    state.stored = Some(stored);
    let file = settings_file();
    paths::write_atomic_plain(&file, &body).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn read_key(state: &mut State) -> Option<String> {
    if let Some(key) = &state.key {
        return key.clone();
    }
    let key = if keychain_works(state) {
        keychain::read(KEYCHAIN_USER)
    } else {
        None
    };
    state.key = Some(key.clone());
    key
}

fn public_settings(state: &mut State) -> Value {
    let stored = load(state);
    let has_key = read_key(state).is_some();
    let has_search_key = search_key(state, searched_by(&stored)).is_some();
    let providers: Vec<Value> = PROVIDERS
        .iter()
        .map(|provider| {
            json!({
                "id": provider.id,
                "label": provider.label,
                "baseUrl": provider.base_url,
                "needsKey": provider.needs_key,
                "defaultModel": provider.default_model,
                "keyUrl": provider.key_url,
            })
        })
        .collect();
    json!({
        "provider": stored.provider,
        "model": stored.model,
        "baseUrl": stored.base_url,
        "hasKey": has_key,
        "keyStorage": if keychain_works(state) { "system" } else { "session" },
        "providers": providers,
        "search": {
            "provider": stored.search,
            "url": stored.search_url,
            "hasKey": has_search_key,
        },
    })
}

pub fn settings() -> Value {
    let mut state = STATE.lock().unwrap_or_else(|poison| poison.into_inner());
    public_settings(&mut state)
}

fn set_key(state: &mut State, key: Option<String>) {
    if keychain_works(state) {
        keychain::write(KEYCHAIN_USER, key.as_deref());
    }
    state.key = Some(key);
}

// a key of null removes it, a missing key keeps the one there is, changing provider forgets it
pub fn configure(patch: Value) -> Result<Value, String> {
    let mut state = STATE.lock().unwrap_or_else(|poison| poison.into_inner());
    let current = load(&mut state);
    let mut next = current.clone();
    if let Some(id) = patch["provider"]
        .as_str()
        .filter(|id| *id != current.provider)
    {
        let provider = provider_of(id);
        next.provider = provider.id.into();
        next.model = provider.default_model.into();
        next.base_url = provider.base_url.into();
        set_key(&mut state, None);
    }
    if let Some(model) = patch["model"].as_str() {
        next.model = model.trim().chars().take(200).collect();
    }
    if let Some(url) = patch["baseUrl"].as_str() {
        next.base_url = url.trim().trim_end_matches('/').chars().take(500).collect();
    }
    match patch.get("key") {
        Some(Value::Null) => set_key(&mut state, None),
        Some(Value::String(key)) if !key.trim().is_empty() => {
            set_key(&mut state, Some(key.trim().to_string()))
        }
        _ => {}
    }
    let search = &patch["search"];
    if let Some(id) = search["provider"].as_str() {
        next.search = search_provider(id);
    }
    if let Some(url) = search["url"].as_str() {
        next.search_url = url.trim().chars().take(500).collect();
    }
    match search.get("key") {
        Some(Value::Null) => set_search_key(&mut state, searched_by(&next), None),
        Some(Value::String(key)) if !key.trim().is_empty() => {
            set_search_key(&mut state, searched_by(&next), Some(key.trim().to_string()))
        }
        _ => {}
    }
    save(&mut state, next)?;
    Ok(public_settings(&mut state))
}

fn snapshot() -> (Stored, Option<String>) {
    let mut state = STATE.lock().unwrap_or_else(|poison| poison.into_inner());
    let stored = load(&mut state);
    let key = read_key(&mut state);
    (stored, key)
}

// requests to a model on this computer can take many minutes to start answering, so nothing times out
fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(concat!("Morrow/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(20))
        .build()
        .unwrap_or_default()
}

fn describe_error(error: &reqwest::Error, local: bool) -> String {
    let mut reason = error.to_string();
    let mut source = std::error::Error::source(error);
    while let Some(inner) = source {
        reason.push(' ');
        reason.push_str(&inner.to_string());
        source = inner.source();
    }
    let lower = reason.to_lowercase();
    if lower.contains("dns") || lower.contains("lookup") || lower.contains("resolve") {
        return "Could not reach the service. Are you online?".into();
    }
    if error.is_connect() || lower.contains("refused") {
        return if local {
            "Could not reach the model. Check that it is running and the address in Settings is right.".into()
        } else {
            "Could not reach the service. Are you online?".into()
        };
    }
    if lower.contains("reset")
        || lower.contains("closed")
        || lower.contains("incomplete")
        || error.is_body()
    {
        return "The model stopped before answering. It may have run out of memory, try a smaller model.".into();
    }
    reason
}

// why a turn failed, with a code for the reasons the panel words in the chosen language
#[derive(Debug)]
struct Failure {
    message: String,
    code: Option<&'static str>,
    status: Option<u16>,
}

impl From<String> for Failure {
    fn from(message: String) -> Self {
        Failure {
            message,
            code: None,
            status: None,
        }
    }
}

impl From<&str> for Failure {
    fn from(message: &str) -> Self {
        message.to_string().into()
    }
}

const CONTEXT_FULL: &str =
    "Context window limit reached. The conversation no longer fits the model. Start a new chat, or give the model a longer context length in its settings.";

// local_chat: a conversation was sent to a model on this computer
async fn http_error(response: reqwest::Response, local_chat: bool) -> Failure {
    let status = response.status().as_u16();
    // read as text first, a gateway or a local server that crashed often answers in plain text or html
    let body = response.text().await.unwrap_or_default();
    error_of(status, &body, local_chat)
}

fn error_of(status: u16, body: &str, local_chat: bool) -> Failure {
    let (detail, code) = detail_of(status, body);
    let message = match status {
        401 => "The API key was not accepted.".into(),
        403 => "This API key is not allowed to use that model.".into(),
        404 => "That model was not found. Pick another one in Settings.".into(),
        429 => "Too many requests for now, try again in a moment.".into(),
        _ if context_overflow(&detail, &code) => {
            return Failure {
                message: CONTEXT_FULL.into(),
                code: Some("context"),
                status: Some(status),
            }
        }
        // a model on this computer that runs out of room for the conversation often dies without a word,
        // and the server in front of it answers with a bare 500, 502 or 503
        500 | 502 | 503 if local_chat && detail.is_empty() => {
            return Failure {
                message: format!("Context window limit most likely reached: the model returned an error ({status}) without saying why. Start a new chat, or give the model a longer context length in its settings."),
                code: Some("contextLikely"),
                status: Some(status),
            }
        }
        _ if detail.is_empty() => format!("The service returned an error ({status})."),
        _ => format!("The service returned an error ({status}): {detail}"),
    };
    Failure {
        message,
        code: None,
        status: Some(status),
    }
}

// the reason a service gave, and its error code or type, from json in any of the usual shapes or plain text
fn detail_of(status: u16, body: &str) -> (String, String) {
    let text = body.trim();
    if let Ok(json) = serde_json::from_str::<Value>(text) {
        // gemini's openai endpoint wraps its error in a list
        let json = json.get(0).unwrap_or(&json);
        let error = &json["error"];
        let detail = error
            .as_str()
            .or(error["message"].as_str())
            .or(json["message"].as_str())
            .or(json["detail"].as_str())
            .unwrap_or_default()
            .trim()
            .to_string();
        let code = [&error["code"], &error["type"], &json["code"]]
            .iter()
            .find_map(|value| value.as_str())
            .unwrap_or_default()
            .to_string();
        return (detail, code);
    }
    // an html error page or the bare name of the status says nothing more than the number
    let reason = reqwest::StatusCode::from_u16(status)
        .ok()
        .and_then(|status| status.canonical_reason())
        .unwrap_or_default()
        .to_lowercase();
    let words = text
        .trim_start_matches(|letter: char| letter.is_ascii_digit() || letter.is_whitespace())
        .to_lowercase();
    if text.starts_with('<') || words.is_empty() || words == reason {
        return (String::new(), String::new());
    }
    let detail = match text.char_indices().nth(300) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_string(),
    };
    (detail, String::new())
}

// how the services and local servers say a conversation no longer fits the model
fn context_overflow(detail: &str, code: &str) -> bool {
    let code = code.to_lowercase();
    if code.contains("context_length")
        || code.contains("context_size")
        || code.contains("context_window")
    {
        return true;
    }
    let detail = detail.to_lowercase();
    [
        "context length",
        "context_length",
        "context size",
        "context window",
        "context limit",
        "context overflow",
        "maximum context",
        "available context",
        "n_ctx",
        "prompt is too long",
        "input length exceeds",
        "input token count",
    ]
    .iter()
    .any(|phrase| detail.contains(phrase))
}

fn anthropic(request: reqwest::RequestBuilder, key: &str) -> reqwest::RequestBuilder {
    request
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
}

pub async fn models() -> Value {
    let (stored, key) = snapshot();
    let provider = provider_of(&stored.provider);
    if provider.needs_key && key.is_none() {
        return json!({ "ok": false, "models": [], "error": "Add an API key first." });
    }
    let client = client();
    let local = provider.id == "custom";
    let mut models: Vec<String> = Vec::new();
    if provider.id == "anthropic" {
        let key = key.unwrap_or_default();
        let mut after: Option<String> = None;
        loop {
            let mut url = format!("{ANTHROPIC}/models?limit=1000");
            if let Some(after) = &after {
                url.push_str(&format!("&after_id={after}"));
            }
            let response = match anthropic(client.get(url), &key).send().await {
                Ok(response) => response,
                Err(error) => {
                    return json!({ "ok": false, "models": [], "error": describe_error(&error, false) })
                }
            };
            if !response.status().is_success() {
                return json!({ "ok": false, "models": [], "error": http_error(response, false).await.message });
            }
            let page: Value = response.json().await.unwrap_or(Value::Null);
            for item in page["data"].as_array().into_iter().flatten() {
                if let Some(id) = item["id"].as_str() {
                    models.push(id.to_string());
                }
            }
            match (page["has_more"].as_bool(), page["last_id"].as_str()) {
                (Some(true), Some(last)) => after = Some(last.to_string()),
                _ => break,
            }
        }
        return json!({ "ok": true, "models": models });
    }
    let mut request = client.get(format!("{}/models", stored.base_url));
    if let Some(key) = &key {
        request = request.bearer_auth(key);
    }
    let response = match request.send().await {
        Ok(response) => response,
        Err(error) => {
            return json!({ "ok": false, "models": [], "error": describe_error(&error, local) })
        }
    };
    // listing the models sends no conversation, so a bare failure says nothing about the context window
    if !response.status().is_success() {
        return json!({ "ok": false, "models": [], "error": http_error(response, false).await.message });
    }
    let body: Value = response.json().await.unwrap_or(Value::Null);
    let skip = [
        "embed",
        "tts",
        "whisper",
        "dall-e",
        "moderation",
        "transcribe",
        "image",
        "audio",
        "realtime",
        "imagen",
        "veo",
    ];
    // only models that chat, not the ones for pictures, speech or embeddings
    for item in body["data"].as_array().into_iter().flatten() {
        let id = match &item["id"] {
            Value::String(id) => id.trim_start_matches("models/").to_string(),
            other => other.to_string(),
        };
        // opencode says of each model what it is for
        if provider.id == "opencode" && item["type"].as_str().is_some_and(|kind| kind != "chat") {
            continue;
        }
        let lower = id.to_lowercase();
        if !id.is_empty() && !skip.iter().any(|word| lower.contains(word)) {
            models.push(id);
        }
    }
    models.sort();
    json!({ "ok": true, "models": models })
}

pub fn cancel(id: &str) {
    if let Some(sender) = RUNNING
        .lock()
        .ok()
        .and_then(|mut running| running.as_mut()?.remove(id))
    {
        let _ = sender.send(());
    }
}

// one reply from the model: the new input is added to the history, the reply comes back with it
pub async fn turn(request: Value) -> Value {
    let (stored, key) = snapshot();
    let provider = provider_of(&stored.provider);
    if provider.needs_key && key.is_none() {
        return json!({ "ok": false, "error": "Add an API key in Settings first." });
    }
    if stored.model.is_empty() {
        return json!({ "ok": false, "error": "Choose a model in Settings first." });
    }
    let id = request["id"].as_str().unwrap_or_default().to_string();
    let (stop, stopped) = oneshot::channel();
    if let Ok(mut running) = RUNNING.lock() {
        running
            .get_or_insert_with(HashMap::new)
            .insert(id.clone(), stop);
    }
    let work = async {
        if provider.id == "anthropic" {
            claude_turn(&request, &stored, key.as_deref().unwrap_or_default()).await
        } else {
            compatible_turn(&request, &stored, key.as_deref()).await
        }
    };
    let result = tokio::select! {
        result = work => result.unwrap_or_else(|failure| {
            json!({ "ok": false, "error": failure.message, "code": failure.code, "status": failure.status })
        }),
        _ = stopped => json!({ "ok": false, "error": "Stopped." }),
    };
    if let Ok(mut running) = RUNNING.lock() {
        running.get_or_insert_with(HashMap::new).remove(&id);
    }
    result
}

// the web searched for the model, which asked for it with a tool
pub async fn web_search(request: Value) -> Value {
    let search = {
        let mut state = STATE.lock().unwrap_or_else(|poison| poison.into_inner());
        let stored = load(&mut state);
        let provider = searched_by(&stored).to_string();
        search::Search {
            key: search_key(&mut state, &provider),
            provider,
            url: stored.search_url,
        }
    };
    let id = request["id"].as_str().unwrap_or_default().to_string();
    let (stop, stopped) = oneshot::channel();
    if let Ok(mut running) = RUNNING.lock() {
        running
            .get_or_insert_with(HashMap::new)
            .insert(id.clone(), stop);
    }
    let query = request["query"].as_str().unwrap_or_default();
    let result = tokio::select! {
        result = search::run(&search, query) => result,
        _ = stopped => Err("Stopped.".to_string()),
    };
    if let Ok(mut running) = RUNNING.lock() {
        running.get_or_insert_with(HashMap::new).remove(&id);
    }
    match result {
        Ok(text) => json!({ "ok": true, "text": text }),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

// pictures sent with a message, each { mediaType, data } with the data in base64
fn images_of(add: &Value) -> Vec<(String, String)> {
    add["images"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|image| {
            let kind = image["mediaType"].as_str()?;
            let data = image["data"].as_str()?;
            matches!(
                kind,
                "image/jpeg" | "image/png" | "image/gif" | "image/webp"
            )
            .then(|| (kind.to_string(), data.to_string()))
        })
        .take(MAX_IMAGES)
        .collect()
}

fn claude_images(add: &Value) -> Vec<Value> {
    images_of(add)
        .into_iter()
        .map(|(kind, data)| {
            json!({ "type": "image", "source": { "type": "base64", "media_type": kind, "data": data } })
        })
        .collect()
}

// claude models before 4.6 have the first web search tool and think within a budget, later ones decide
// how much to think themselves
fn older_claude(model: &str) -> bool {
    let model = model.to_ascii_lowercase();
    model.starts_with("claude-3")
        || [
            "-4-5",
            "-4-1",
            "-4-0",
            "-4-2025",
            "opus-4-2025",
            "sonnet-4-2025",
        ]
        .iter()
        .any(|old| model.contains(old))
}

// one request to claude with what the panel asked for: searching the web and thinking longer
fn claude_body(request: &Value, stored: &Stored, history: &[Value]) -> Value {
    let mut tools: Vec<Value> = request["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|tool| json!({ "name": tool["name"], "description": tool["description"], "input_schema": tool["parameters"] }))
        .collect();
    let older = older_claude(&stored.model);
    let options = &request["options"];
    if options["webSearch"].as_bool() == Some(true) {
        tools.push(json!({
            "type": if older { "web_search_20250305" } else { "web_search_20260318" },
            "name": "web_search",
            "max_uses": 5,
        }));
    }
    let mut body = json!({
        "model": stored.model,
        "max_tokens": MAX_TOKENS,
        "system": request["system"],
        "tools": tools,
        "messages": history,
        // the rules and tools stay the same all conversation, so they are read from the cache after the first turn
        "cache_control": { "type": "ephemeral" },
        // a declined request is answered by the model anthropic recommends for it instead of stopping
        "fallbacks": "default",
    });
    if options["reasoning"].as_bool() == Some(true) {
        if older {
            body["thinking"] = json!({ "type": "enabled", "budget_tokens": MAX_TOKENS / 2 });
        } else {
            body["thinking"] = json!({ "type": "adaptive" });
            body["output_config"] = json!({ "effort": "high" });
        }
    }
    body
}

async fn claude_turn(request: &Value, stored: &Stored, key: &str) -> Result<Value, Failure> {
    let mut history = request["history"].as_array().cloned().unwrap_or_default();
    let add = &request["add"];
    let images = claude_images(add);
    if add["kind"] == "user" {
        if images.is_empty() {
            history.push(json!({ "role": "user", "content": add["text"] }));
        } else {
            let mut content = images;
            content.push(json!({ "type": "text", "text": add["text"] }));
            history.push(json!({ "role": "user", "content": content }));
        }
    } else {
        let mut content: Vec<Value> = add["results"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|result| {
                let mut block = json!({
                    "type": "tool_result",
                    "tool_use_id": result["id"],
                    "content": result["content"],
                });
                if result["isError"].as_bool() == Some(true) {
                    block["is_error"] = json!(true);
                }
                block
            })
            .collect();
        if let Some(text) = add["text"].as_str().filter(|text| !text.is_empty()) {
            content.push(json!({ "type": "text", "text": text }));
        }
        // pictures from the pages the tools read come after the results, which have to be first
        content.extend(images);
        history.push(json!({ "role": "user", "content": content }));
    }
    let mut content: Vec<Value> = Vec::new();
    let mut reply = Value::Null;
    // a long web search pauses the turn, sending it back as it is lets claude carry on
    for _ in 0..MAX_PAUSES {
        let body = claude_body(request, stored, &history);
        let response = anthropic(
            client().post(format!("{ANTHROPIC}/messages?beta=true")),
            key,
        )
        .header("anthropic-beta", "server-side-fallback-2026-07-01")
        .json(&body)
        .send()
        .await
        .map_err(|error| describe_error(&error, false))?;
        if !response.status().is_success() {
            return Err(http_error(response, false).await);
        }
        reply = response
            .json()
            .await
            .map_err(|error| describe_error(&error, false))?;
        let part = reply["content"].as_array().cloned().unwrap_or_default();
        // the whole reply goes back next time, as it came, so nothing the model needs is lost
        history.push(json!({ "role": "assistant", "content": part }));
        content.extend(part);
        if reply["stop_reason"] != "pause_turn" {
            break;
        }
    }
    // an answer from the web comes in pieces split around what each cites, they belong on one line
    let mut text = String::new();
    let mut cited = false;
    for block in content.iter().filter(|block| block["type"] == "text") {
        let Some(part) = block["text"].as_str() else {
            continue;
        };
        let cites = block["citations"].is_array();
        if !text.is_empty() && !cites && !cited {
            text.push_str("\n\n");
        }
        text.push_str(part);
        cited = cites;
    }
    // what was searched for, shown in the panel like the tools morrow runs
    let searches: Vec<Value> = content
        .iter()
        .filter(|block| block["type"] == "server_tool_use" && block["name"] == "web_search")
        .map(|block| block["input"]["query"].clone())
        .filter(Value::is_string)
        .collect();
    let tool_calls: Vec<Value> = content
        .iter()
        .filter(|block| block["type"] == "tool_use")
        .map(|block| {
            json!({
                "id": block["id"],
                "name": block["name"],
                "input": if block["input"].is_object() { block["input"].clone() } else { json!({}) },
            })
        })
        .collect();
    let model = reply["model"].as_str().unwrap_or(&stored.model).to_string();
    let reason = reply["stop_reason"].as_str().unwrap_or_default();
    if reason == "model_context_window_exceeded" {
        return Err(Failure {
            message: CONTEXT_FULL.into(),
            code: Some("context"),
            status: None,
        });
    }
    if reason == "refusal" {
        let explanation = reply["stop_details"]["explanation"]
            .as_str()
            .unwrap_or("The model declined to answer this.");
        return Ok(json!({
            "ok": true,
            "history": history,
            "text": if text.is_empty() { explanation.to_string() } else { text },
            "toolCalls": [],
            "stop": "refusal",
            "model": model,
            "searches": searches,
        }));
    }
    let stop = if reason == "max_tokens" {
        "length"
    } else if !tool_calls.is_empty() && reason == "tool_use" {
        "tools"
    } else {
        "done"
    };
    Ok(json!({
        "ok": true,
        "history": history,
        "text": text,
        "toolCalls": tool_calls,
        "stop": stop,
        "model": model,
        "searches": searches,
    }))
}

fn parse_arguments(raw: Option<&str>) -> Value {
    match raw {
        None | Some("") => json!({}),
        Some(raw) => match serde_json::from_str::<Value>(raw) {
            Ok(value) if value.is_object() => value,
            Ok(_) => json!({}),
            Err(_) => json!({ "__invalid": raw }),
        },
    }
}

async fn compatible_turn(
    request: &Value,
    stored: &Stored,
    key: Option<&str>,
) -> Result<Value, Failure> {
    let mut history = request["history"].as_array().cloned().unwrap_or_default();
    let add = &request["add"];
    // pictures go in a user message as data urls, the way openai's api takes them
    let pictures: Vec<Value> = images_of(add)
        .into_iter()
        .map(|(kind, data)| json!({ "type": "image_url", "image_url": { "url": format!("data:{kind};base64,{data}") } }))
        .collect();
    let with_pictures = |text: &Value| -> Value {
        if pictures.is_empty() {
            return text.clone();
        }
        let mut content = vec![json!({ "type": "text", "text": text })];
        content.extend(pictures.iter().cloned());
        Value::Array(content)
    };
    if add["kind"] == "user" {
        history.push(json!({ "role": "user", "content": with_pictures(&add["text"]) }));
    } else {
        for result in add["results"].as_array().into_iter().flatten() {
            let content = result["content"].as_str().unwrap_or_default();
            history.push(json!({
                "role": "tool",
                "tool_call_id": result["id"],
                "content": if result["isError"].as_bool() == Some(true) { format!("Error: {content}") } else { content.to_string() },
            }));
        }
        match add["text"].as_str().filter(|text| !text.is_empty()) {
            Some(text) => {
                history.push(json!({ "role": "user", "content": with_pictures(&json!(text)) }))
            }
            None if !pictures.is_empty() => history.push(json!({
                "role": "user",
                "content": with_pictures(&json!("The pictures on the pages just read.")),
            })),
            None => {}
        }
    }
    let mut messages = vec![json!({ "role": "system", "content": request["system"] })];
    messages.extend(history.iter().cloned());
    let tools: Vec<Value> = request["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|tool| {
            json!({
                "type": "function",
                "function": { "name": tool["name"], "description": tool["description"], "parameters": tool["parameters"] },
            })
        })
        .collect();
    let mut body = json!({ "model": stored.model, "messages": messages, "tools": tools });
    let options = &request["options"];
    if options["reasoning"].as_bool() == Some(true) {
        if stored.provider == "openrouter" {
            body["reasoning"] = json!({ "effort": "high" });
        } else {
            body["reasoning_effort"] = json!("high");
        }
    }
    // openrouter searches the web for any model it serves
    if options["webSearch"].as_bool() == Some(true) && stored.provider == "openrouter" {
        body["plugins"] = json!([{ "id": "web" }]);
    }
    let mut post = client()
        .post(format!("{}/chat/completions", stored.base_url))
        .json(&body);
    if let Some(key) = key {
        post = post.bearer_auth(key);
    }
    // openrouter shows where requests come from
    if stored.provider == "openrouter" {
        post = post.header("X-Title", "Morrow");
    }
    let local = stored.provider == "custom";
    let response = post
        .send()
        .await
        .map_err(|error| describe_error(&error, local))?;
    if !response.status().is_success() {
        return Err(http_error(response, local).await);
    }
    let body: Value = response
        .json()
        .await
        .map_err(|error| describe_error(&error, local))?;
    let choice = &body["choices"][0];
    let message = &choice["message"];
    if !message.is_object() {
        return Err("The service sent back an empty reply.".into());
    }
    let stamp = paths::now_ms();
    let calls: Vec<Value> = message["tool_calls"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(index, call)| {
            let mut call = call.clone();
            if call["id"].as_str().is_none_or(str::is_empty) {
                call["id"] = json!(format!("call_{stamp:x}_{index}"));
            }
            call["type"] = json!("function");
            call
        })
        .collect();
    let content = message["content"].as_str().unwrap_or_default().to_string();
    let mut entry = json!({ "role": "assistant", "content": content });
    if !calls.is_empty() {
        entry["tool_calls"] = json!(calls);
    }
    history.push(entry);
    let tool_calls: Vec<Value> = calls
        .iter()
        .map(|call| {
            json!({
                "id": call["id"],
                "name": call["function"]["name"].as_str().unwrap_or_default(),
                "input": parse_arguments(call["function"]["arguments"].as_str()),
            })
        })
        .collect();
    let finish = choice["finish_reason"].as_str().unwrap_or_default();
    let refusal = message["refusal"].as_str().filter(|text| !text.is_empty());
    let refused = finish == "content_filter" || refusal.is_some();
    let text = if message["content"].is_string() {
        content
    } else {
        refusal.unwrap_or_default().to_string()
    };
    let stop = if refused {
        "refusal"
    } else if finish == "length" {
        "length"
    } else if !tool_calls.is_empty() {
        "tools"
    } else {
        "done"
    };
    Ok(json!({
        "ok": true,
        "history": history,
        "text": text,
        "toolCalls": if refused { vec![] } else { tool_calls },
        "stop": stop,
        "model": body["model"].as_str().unwrap_or(&stored.model),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_conversation_too_long_for_the_model_is_named() {
        let bodies = [
            (
                400,
                r#"{"error":{"message":"This model's maximum context length is 8192 tokens.","type":"invalid_request_error","code":"context_length_exceeded"}}"#,
            ),
            (
                400,
                r#"{"error":{"code":400,"message":"the request exceeds the available context size, try increasing it","type":"exceed_context_size_error"}}"#,
            ),
            (
                400,
                r#"{"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 210000 tokens > 200000 maximum"}}"#,
            ),
            (
                500,
                r#"{"error":"input length exceeds the context length"}"#,
            ),
            (
                400,
                r#"{"detail":"Trying to keep the first 9000 tokens when context the overflows. However, the model is loaded with context length of only 4096 tokens."}"#,
            ),
            (
                502,
                "upstream: n_ctx is 4096 but the prompt has 5000 tokens",
            ),
            (
                400,
                r#"{"type":"error","error":{"type":"invalid_request_error","message":"input length and `max_tokens` exceed context limit: 197000 + 8192 > 200000, decrease input length or `max_tokens` and try again"}}"#,
            ),
            (
                400,
                r#"[{"error":{"code":400,"message":"The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).","status":"INVALID_ARGUMENT"}}]"#,
            ),
        ];
        for (status, body) in bodies {
            let failure = error_of(status, body, true);
            assert_eq!(failure.code, Some("context"), "{body}");
            assert_eq!(failure.message, CONTEXT_FULL);
            assert_eq!(failure.status, Some(status));
        }
    }

    #[test]
    fn a_bare_gateway_error_from_a_local_model_points_at_the_context_window() {
        for body in [
            "",
            "Bad Gateway",
            "502 Bad Gateway",
            "<html><body><h1>502 Bad Gateway</h1></body></html>",
        ] {
            let failure = error_of(502, body, true);
            assert_eq!(failure.code, Some("contextLikely"), "{body}");
            assert!(failure.message.contains("(502)"));
        }
        // a service on the internet says nothing about the conversation when its gateway fails
        let failure = error_of(502, "Bad Gateway", false);
        assert_eq!(failure.code, None);
        assert_eq!(failure.message, "The service returned an error (502).");
    }

    #[test]
    fn other_errors_keep_their_own_reason() {
        let failure = error_of(500, "model runner has unexpectedly stopped", true);
        assert_eq!(failure.code, None);
        assert_eq!(
            failure.message,
            "The service returned an error (500): model runner has unexpectedly stopped"
        );
        let failure = error_of(400, r#"{"detail":"unknown field: tools"}"#, false);
        assert_eq!(
            failure.message,
            "The service returned an error (400): unknown field: tools"
        );
        assert_eq!(
            error_of(
                400,
                r#"[{"error":{"code":400,"message":"Invalid value at 'tools'"}}]"#,
                false
            )
            .message,
            "The service returned an error (400): Invalid value at 'tools'"
        );
        assert_eq!(
            error_of(401, r#"{"error":"context length"}"#, false).code,
            None
        );
        assert_eq!(
            error_of(429, "", false).message,
            "Too many requests for now, try again in a moment."
        );
        assert_eq!(error_of(404, "", true).code, None);
    }

    #[test]
    fn a_long_plain_text_reason_is_shortened() {
        let failure = error_of(500, &"é".repeat(400), false);
        assert!(failure.message.ends_with('…'));
        assert_eq!(failure.message.matches('é').count(), 300);
    }
}
