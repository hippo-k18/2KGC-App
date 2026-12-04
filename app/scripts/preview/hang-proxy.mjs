// A TCP proxy for testing what the app does on a bad network (T481 round 3).
// Put it in front of an emulator and point the preview build at it, e.g.
//   node app/scripts/preview/hang-proxy.mjs 9462 9482
//   EXPO_PUBLIC_EMULATOR_STORAGE_PORT=9462 app/scripts/preview/build-ios.sh
// Then write the mode into the `mode` file next to this script, read on every
// connection and chunk: pass (forward), hang (accept, never answer), reset (RST).
import net from 'node:net';
import fs from 'node:fs';
const [listen, target] = [Number(process.argv[2]), Number(process.argv[3])];
const mode = () => { try { return fs.readFileSync(new URL('./mode', import.meta.url), 'utf8').trim(); } catch { return 'pass'; } };
net.createServer((c) => {
  c.on('error', () => {});
  let u = null;
  const handle = (chunk) => {
    const m = mode();
    if (m === 'hang') return;
    if (m === 'reset') { console.log(new Date().toISOString(), 'reset'); c.resetAndDestroy(); u?.destroy(); return; }
    if (!u) {
      u = net.connect(target, '127.0.0.1');
      u.on('data', (d) => { if (mode() === 'pass') c.write(d); });
      u.on('error', () => c.destroy()); u.on('close', () => c.end());
    }
    u.write(chunk);
  };
  const m0 = mode();
  console.log(new Date().toISOString(), 'conn', m0);
  if (m0 === 'reset') { c.resetAndDestroy(); return; }
  c.on('data', handle);
  c.on('close', () => u?.destroy());
}).listen(listen, '127.0.0.1', () => console.log('proxy', listen, '->', target));
