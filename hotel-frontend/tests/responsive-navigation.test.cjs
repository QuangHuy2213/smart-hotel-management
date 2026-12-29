/* Offline component interaction tests, intentionally not a viewport/layout test.
   Run: node --test tests/responsive-navigation.test.cjs */
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
global.window = dom.window;
global.document = dom.window.document;
global.localStorage = dom.window.localStorage;
Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
global.HTMLElement = dom.window.HTMLElement;
global.Element = dom.window.Element;
global.Node = dom.window.Node;
global.KeyboardEvent = dom.window.KeyboardEvent;
global.MouseEvent = dom.window.MouseEvent;
global.IS_REACT_ACT_ENVIRONMENT = true;
const React = require('react');
const { MemoryRouter } = require('react-router-dom');
const { render, fireEvent, cleanup, act } = require('@testing-library/react');
const screens = new Map();
window.matchMedia = query => {
  if (!screens.has(query)) {
    const listeners = new Set();
    screens.set(query, {
      matches: false, media: query,
      addEventListener: (_event, fn) => listeners.add(fn),
      removeEventListener: (_event, fn) => listeners.delete(fn),
      set(value) { this.matches = value; for (const fn of listeners) fn({ matches: value }); },
    });
  }
  return screens.get(query);
};
let user = null;
const store = selector => selector({ user, accessToken: user ? 'test-token' : null, logout() {} });
store.getState = () => ({ logout() {} });
const noop = () => null;
const cache = new Map();
function component(relative) {
  if (cache.has(relative)) return cache.get(relative);
  const file = path.resolve(__dirname, '../src', relative);
  const source = fs.readFileSync(file, 'utf8').replace(/import\.meta\.env/g, '({})');
  const code = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true }
  }).outputText;
  const mod = { exports: {} };
  function mockedRequire(name) {
    if (name.endsWith('.css')) return {};
    if (name.includes('auth.store')) return { useAuthStore: store };
    if (name.includes('HotelCompare')) return { useCompareHotels: () => [] };
    if (name.includes('management-navigation')) return { managementPath: () => '/admin/dashboard' };
    if (name.includes('RealtimeToast')) return { confirmPopup: async () => true };
    if (name.includes('NotificationBell') || name.includes('NotificationsBell') || name.includes('VoynestaLogo')) return { __esModule: true, default: noop };
    if (name.includes('BookingQrDialog')) return { StaffBookingLookupDialog: noop };
    if (name.endsWith('/AdminLayout')) return component('admin/components/AdminLayout.tsx');
    return require(name);
  }
  new Function('require','module','exports',code)(mockedRequire,mod,mod.exports);
  cache.set(relative, mod.exports);
  return mod.exports;
}
function mount(relative, route, props = {}) {
  const View = component(relative).default;
  return render(React.createElement(MemoryRouter, { initialEntries: [route] }, React.createElement(View, props)));
}
function expanded(button) { return button.getAttribute('aria-expanded') === 'true'; }
afterEach(() => { cleanup(); screens.clear(); user = null; });

test('guest menu toggles, closes on Escape and returns focus', () => {
  const view = mount('components/SiteHeader.tsx','/',{ socket: null });
  const button = view.getByRole('button',{ name:'Mở menu điều hướng' });
  const nav = view.container.querySelector('#site-primary-nav');
  assert.equal(expanded(button),false);
  fireEvent.click(button);
  assert.equal(expanded(button),true);
  assert.ok(nav.classList.contains('site-header__nav--open'));
  fireEvent.keyDown(document,{ key:'Escape' });
  assert.equal(expanded(button),false);
  assert.equal(document.activeElement,button);
});
test('guest menu closes after route selection, outside click, and desktop breakpoint', () => {
  const view = mount('components/SiteHeader.tsx','/',{ socket: null });
  const button = view.getByRole('button',{ name:'Mở menu điều hướng' });
  fireEvent.click(button);
  fireEvent.click(view.getByRole('link',{ name:/Khám phá bản đồ/ }));
  assert.equal(expanded(button),false);
  fireEvent.click(button);
  fireEvent.click(document.body);
  assert.equal(expanded(button),false);
  fireEvent.click(button);
  act(() => screens.get('(min-width: 1101px)').set(true));
  assert.equal(expanded(button),false);
});
for (const [role,file,route,id] of [
  ['ADMIN','admin/components/AdminLayout.tsx','/admin/dashboard','admin-sidebar'],
  ['STAFF','partner/components/PartnerLayout.tsx','/partner/dashboard','partner-sidebar'],
]) {
  test(role+' drawer opens, closes on Escape, backdrop, and resize', () => {
    user = { id:'test-user', role, email:'test@example.invalid', fullName:'Test User' };
    const view = mount(file,route);
    const toggle = view.container.querySelector('.admin-menu-toggle');
    const side = view.container.querySelector('#'+id);
    assert.equal(expanded(toggle),false);
    fireEvent.click(toggle);
    assert.equal(expanded(toggle),true);
    assert.ok(side.classList.contains('admin-sidebar--open'));
    fireEvent.keyDown(window,{ key:'Escape' });
    assert.equal(expanded(toggle),false);
    fireEvent.click(toggle);
    fireEvent.click(view.container.querySelector('.admin-sidebar-overlay'));
    assert.equal(expanded(toggle),false);
    fireEvent.click(toggle);
    act(() => screens.get('(min-width: 1200px)').set(true));
    assert.equal(expanded(toggle),false);
  });
}

test('compare tray publishes measured height and cleans up on unmount', () => {
  window.localStorage.setItem('smart-hotel:compare:v1', JSON.stringify([
    { id:'00000000-0000-4000-8000-000000000001',slug:'hotel-a',name:'Hotel A',imageUrl:null },
  ]));
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () { return { height: 126 }; };
  try {
    const { HotelCompareBar } = component('components/HotelCompare.tsx');
    const view = render(React.createElement(MemoryRouter, {initialEntries:['/']}, React.createElement(HotelCompareBar)));
    assert.equal(document.documentElement.style.getPropertyValue('--voy-compare-height'),'126px');
    view.unmount();
    assert.equal(document.documentElement.style.getPropertyValue('--voy-compare-height'),'');
  } finally {
    HTMLElement.prototype.getBoundingClientRect = originalRect;
    window.localStorage.removeItem('smart-hotel:compare:v1');
  }
});
