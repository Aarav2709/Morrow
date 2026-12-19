// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { parseRoute, routeHash } from './router';
import type { Route } from './router';

describe('routes', () => {
  it('lead to the notifications and back', () => {
    expect(parseRoute('#/notifications')).toEqual({ name: 'notifications' });
    expect(routeHash({ name: 'notifications' })).toBe('#/notifications');
  });

  it('open the tasks calendar on a day, and an event on it, from a notification', () => {
    const route: Route = { name: 'tasks', day: '2027-02-08', event: 'h/carnival 2027' };
    expect(parseRoute(routeHash(route))).toEqual(route);
    expect(parseRoute(routeHash({ name: 'tasks', day: '2027-02-08' }))).toEqual({
      name: 'tasks',
      day: '2027-02-08',
      event: null,
    });
    expect(routeHash({ name: 'tasks' })).toBe('#/tasks');
    expect(parseRoute('#/tasks')).toEqual({ name: 'tasks' });
    // a day that is not one is left out
    expect(parseRoute('#/tasks?day=soon')).toEqual({ name: 'tasks' });
  });
});
