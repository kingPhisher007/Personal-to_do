/* Runs before the page paints, so there is no flash of the wrong theme.
 * Two independent choices, both remembered on this device:
 *   style: 'wood' (shelves and planks) or 'paper' (plain, flat, one accent)
 *   mode:  'auto' (light from 06:00 to 19:00, dark otherwise), 'light' or 'dark' */
(function () {
  var DAY_FROM = 6;
  var DAY_TO = 19;
  var BAR = { wood: { light: '#b9864a', dark: '#6a4727' }, paper: { light: '#fffdf8', dark: '#25241f' },
    glass: { light: '#d9d4f5', dark: '#1a1730' }, ios: { light: '#eef0f5', dark: '#0c0d12' } };

  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function write(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } }

  var mode = read('mode');
  if (mode !== 'auto' && mode !== 'light' && mode !== 'dark') mode = 'auto';
  var wall = read('wall') === 'off' ? 'off' : 'on';
  var style = read('style');
  // first run of v2.0: start on the new iOS looks (glass with a mouse, light on touch). Any style can be picked again.
  if (!read('v2')) {
    style = window.matchMedia && matchMedia('(pointer: coarse)').matches ? 'ios' : 'glass';
    wall = 'off';
    write('style', style); write('wall', wall); write('v2', '1');
  }
  // v2.1: clear glass needs something to see through, so show the picture behind it (can be switched off again)
  if (!read('v21')) { if (style === 'glass') { wall = 'on'; write('wall', wall); } write('v21', '1'); }
  // v2.2: new picture, shown on both iOS looks (can be switched off again)
  if (!read('v22')) { if (style === 'glass' || style === 'ios') { wall = 'on'; write('wall', wall); } write('v22', '1'); }
  // v2.3: the photo is gone, a graffiti wall takes its place on both iOS looks (can be switched off again)
  if (!read('v23')) { if (style === 'glass' || style === 'ios') { wall = 'on'; write('wall', wall); } write('v23', '1'); }
  if (!BAR[style]) style = 'glass';

  var T = (window.Theme = {
    mode: mode,
    style: style,
    wall: wall,
    resolve: function () {
      if (T.mode === 'light' || T.mode === 'dark') return T.mode;
      var h = new Date().getHours();
      return h >= DAY_FROM && h < DAY_TO ? 'light' : 'dark';
    },
    apply: function () {
      var r = T.style === 'glass' && T.wall === 'on' ? 'dark' : T.resolve(); // clear glass over a dark picture needs light text
      var d = document.documentElement;
      d.dataset.theme = r;
      var ui = T.style === 'glass' || T.style === 'ios';
      d.dataset.style = ui ? 'paper' : T.style; // the iOS looks build on the flat paper rules
      if (ui) d.dataset.ui = T.style; else delete d.dataset.ui;
      d.dataset.wall = T.wall;
      var m = document.querySelector('meta[name="theme-color"]');
      if (m) m.content = BAR[T.style][r];
      return r;
    },
    setMode: function (m) { T.mode = m; write('mode', m); return T.apply(); },
    setStyle: function (s) { T.style = s; write('style', s); return T.apply(); },
    setWall: function (w) { T.wall = w === 'off' ? 'off' : 'on'; write('wall', T.wall); return T.apply(); },
  });
  T.apply();
})();
