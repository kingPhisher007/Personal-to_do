/* Runs before the page paints, so there is no flash of the wrong colours.
 * One look, three modes, remembered on this device:
 *   auto  light from 06:00 to 19:00, dark otherwise
 *   light / dark  always */
(function () {
  var DAY_FROM = 6, DAY_TO = 19;
  var BAR = { light: '#f4f5f7', dark: '#0e1014' };
  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function write(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } }

  var mode = read('mode');
  if (mode !== 'auto' && mode !== 'light' && mode !== 'dark') mode = 'auto';
  // v3 has one look: forget the old style choices
  ['style', 'wall', 'v2', 'v21', 'v22', 'v23'].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } });

  var T = (window.Theme = {
    mode: mode,
    resolve: function () {
      if (T.mode === 'light' || T.mode === 'dark') return T.mode;
      var h = new Date().getHours();
      return h >= DAY_FROM && h < DAY_TO ? 'light' : 'dark';
    },
    apply: function () {
      var r = T.resolve();
      document.documentElement.dataset.theme = r;
      var m = document.querySelector('meta[name="theme-color"]');
      if (m) m.content = BAR[r];
      return r;
    },
    setMode: function (m) { T.mode = m; write('mode', m); return T.apply(); },
  });
  T.apply();
})();
