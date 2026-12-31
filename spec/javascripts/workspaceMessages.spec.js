import AircallWorkspace from '../../src/javascripts/aircallWorkspace.js';

const productionOrigin = 'https://workspace.aircall.io';

function setup(options) {
  const host = { addEventListener: jest.fn() };
  const onLogin = jest.fn();
  const onLogout = jest.fn();
  const sdk = new AircallWorkspace({ window: host, onLogin, onLogout, ...options });
  const listener = host.addEventListener.mock.calls[0][1];
  const receive = (name, { origin = productionOrigin, source, value }) =>
    listener({ origin, source, data: { name: `apm_phone_${name}`, value } });
  return { sdk, receive, onLogin, onLogout };
}

function makeIframe() {
  return document.body.appendChild(document.createElement('iframe'));
}

afterEach(() => {
  document.body.textContent = '';
});

it('ignores messages from outside the configured origin, even from the right iframe', () => {
  document.body.innerHTML = '<div id="workspace"></div>';
  const { sdk, receive, onLogin, onLogout } = setup({ domToLoadWorkspace: '#workspace' });
  const source = document.querySelector('#workspace iframe').contentWindow;
  const onEvent = jest.fn();
  sdk.on('example', onEvent);

  receive('loaded', { origin: 'https://unrelated.example', source });
  expect(onLogin).not.toHaveBeenCalled();
  receive('loaded', { source });
  expect(onLogin).toHaveBeenCalledTimes(1);

  receive('example', { origin: 'https://unrelated.example', source });
  receive('logout', { origin: 'https://unrelated.example', source });
  expect(onEvent).not.toHaveBeenCalled();
  expect(onLogout).not.toHaveBeenCalled();
});

it('logs only the event name for received Workspace messages in debug mode', () => {
  const info = jest.spyOn(console, 'info').mockImplementation(() => {});
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    document.body.innerHTML = '<div id="workspace"></div>';
    const { receive } = setup({ debug: true, domToLoadWorkspace: '#workspace' });
    const source = document.querySelector('#workspace iframe').contentWindow;

    receive('loaded', { origin: 'https://unrelated.example', source });
    expect(info).not.toHaveBeenCalled();

    receive('loaded', { source, value: { email: 'agent@example.test' } });
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith(
      '[AircallEverywhere] [event listener] received event',
      'apm_phone_loaded'
    );
  } finally {
    info.mockRestore();
    warn.mockRestore();
  }
});

it('only accepts the iframe the SDK created and allows it to log in again', () => {
  document.body.innerHTML = '<div id="workspace"></div>';
  const { sdk, receive, onLogin, onLogout } = setup({ domToLoadWorkspace: '#workspace' });
  const source = document.querySelector('#workspace iframe').contentWindow;
  const otherSource = makeIframe().contentWindow;

  receive('loaded', { source: otherSource });
  expect(onLogin).not.toHaveBeenCalled();
  receive('loaded', { source });
  expect(onLogin).toHaveBeenCalledTimes(1);
  receive('loaded', { source: otherSource });
  expect(sdk.workspaceWindow.source).toBe(source);

  receive('logout', { source });
  expect(onLogout).toHaveBeenCalledTimes(1);
  receive('loaded', { source });
  expect(onLogin).toHaveBeenCalledTimes(2);
});

it('binds a manual embed to the first valid handshake and keeps that source after logout', () => {
  const origin = 'https://workspace.example:8443';
  const { sdk, receive, onLogin, onLogout } = setup({ workspaceUrl: `${origin}/phone` });
  const source = { postMessage: jest.fn() };
  const otherSource = { postMessage: jest.fn() };
  const onEvent = jest.fn();
  sdk.on('example', onEvent);

  receive('example', { origin, source });
  receive('loaded', { origin: 'https://workspace.example', source });
  expect(onEvent).not.toHaveBeenCalled();
  expect(onLogin).not.toHaveBeenCalled();

  receive('loaded', { origin, source });
  receive('loaded', { origin, source: otherSource });
  receive('example', { origin, source: otherSource });
  receive('example', { origin, source, value: { ok: true } });
  expect(source.postMessage).toHaveBeenCalledWith(
    { name: 'apm_app_isready', path: undefined },
    origin
  );
  expect(otherSource.postMessage).not.toHaveBeenCalled();
  expect(sdk.workspaceWindow.source).toBe(source);
  expect(onEvent).toHaveBeenCalledTimes(1);
  expect(onEvent).toHaveBeenCalledWith({ ok: true });

  receive('logout', { origin, source });
  receive('loaded', { origin, source: otherSource });
  expect(onLogout).toHaveBeenCalledTimes(1);
  expect(onLogin).toHaveBeenCalledTimes(1);
  receive('loaded', { origin, source });
  expect(onLogin).toHaveBeenCalledTimes(2);
});

it('reconnects a manual embed to a replacement iframe after the previous one is gone', () => {
  const { sdk, receive, onLogin } = setup({ path: 'contacts', integrationToLoad: 'zendesk' });
  const source = { closed: false, postMessage: jest.fn() };
  const replacement = { closed: false, postMessage: jest.fn() };
  const onEvent = jest.fn();
  sdk.on('example', onEvent);

  receive('loaded', { source, value: { id: 'previous-user' } });
  receive('integration_settings', { source, value: { previous: true } });
  expect(onLogin).toHaveBeenCalledWith({
    user: { id: 'previous-user' },
    settings: { previous: true },
  });

  source.closed = true;
  receive('loaded', { source });
  receive('loaded', { origin: 'https://unrelated.example', source: replacement });
  receive('example', { source });
  receive('example', { source: replacement });
  expect(source.postMessage).toHaveBeenCalledTimes(2);
  expect(replacement.postMessage).not.toHaveBeenCalled();
  expect(onEvent).not.toHaveBeenCalled();

  receive('loaded', { source: replacement, value: { id: 'replacement-user' } });
  expect(replacement.postMessage).toHaveBeenCalledWith(
    { name: 'apm_app_isready', path: 'contacts' },
    productionOrigin
  );
  expect(onLogin).toHaveBeenCalledTimes(1);
  receive('integration_settings', { source: replacement, value: { replacement: true } });
  expect(onLogin).toHaveBeenLastCalledWith({
    user: { id: 'replacement-user' },
    settings: { replacement: true },
  });
  expect(onLogin).toHaveBeenCalledTimes(2);
  receive('example', { source });
  receive('example', { source: replacement, value: 'reconnected' });
  expect(onEvent).toHaveBeenCalledTimes(1);
  expect(onEvent).toHaveBeenCalledWith('reconnected');
});

it('normalizes the legacy production HTTP URL to HTTPS for both the iframe and messages', () => {
  const { sdk, receive, onLogin } = setup({ workspaceUrl: 'http://workspace.aircall.io' });
  const source = { postMessage: jest.fn() };

  expect(new URL(sdk.getUrlToLoad()).origin).toBe(productionOrigin);
  receive('loaded', { origin: 'http://workspace.aircall.io', source });
  expect(onLogin).not.toHaveBeenCalled();
  receive('loaded', { source });
  expect(onLogin).toHaveBeenCalledTimes(1);
});

it.each([
  'https://dev.aircall-staging.com:3005/',
  'https://deploy-preview-123--workspace.netlify.app/',
])('uses the configured QA origin for loading and messages: %s', (workspaceUrl) => {
  const { sdk, receive, onLogin } = setup({ workspaceUrl });
  const source = { postMessage: jest.fn() };

  expect(sdk.getUrlToLoad()).toBe(`${workspaceUrl}?integration=generic`);
  receive('loaded', { origin: new URL(workspaceUrl).origin, source });
  expect(onLogin).toHaveBeenCalledTimes(1);
});
