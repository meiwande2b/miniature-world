'use strict';
// Headless bridge only. The editor and the standalone viewer need no Node.
// One random local endpoint per job, with strict ordering and bounded buffering.
const fs = require('node:fs'),
  path = require('node:path'),
  { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process'),
  { once } = require('node:events');
const runtime = require('../../browser.cjs');
const engine = path.resolve(__dirname, '../..');
const exe = path.resolve(engine, '../DXR/bin/StudioRay.exe');
async function transfer(page, frames, config, onframe) {
  let WebSocketServer;
  try {
    ({ WebSocketServer } = require(runtime.resolve('ws')));
  } catch {}
  let used = 0;
  if (WebSocketServer && frames.length) {
    const key = '/' + randomBytes(24).toString('hex');
    const srv = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      path: key,
      maxPayload: 268435456,
      perMessageDeflate: false,
      verifyClient: ({ origin }) => origin === 'null',
    });
    let failure = null,
      peer;
    try {
      await once(srv, 'listening');
      srv.on('connection', (ws) => {
        if (peer) {
          ws.close();
          return;
        }
        peer = ws;
        ws.on('error', (err) => {
          failure = err;
        });
        ws.on('message', async (data, binary) => {
          try {
            if (!binary || used >= frames.length) throw Error('光追数据流无效');
            const req = frames[used++];
            await onframe(data, req.frame, req.slice);
            ws.send('ok');
          } catch (e) {
            failure = e;
            ws.close();
          }
        });
      });
      const url = 'ws://127.0.0.1:' + srv.address().port + key;
      // Chrome's emulated offline switch also blocks loopback. Restrict this
      // already-loaded page to this single local socket while streaming.
      await page.evaluate((target) => {
        const meta = document.createElement('meta');
        meta.httpEquiv = 'Content-Security-Policy';
        meta.content =
          "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; worker-src blob:; img-src data: blob:; connect-src " +
          target;
        document.head.appendChild(meta);
      }, url);
      await page.setOfflineMode(false);
      // Keep a single socket, texture bank and delta predecessor. Limit each
      // browser call to one subframe: a feature-length job must not share the
      // developer-tools timeout of a single JS promise.
      await page.evaluate(
        async (url, cfg) => {
          const ws = new WebSocket(url);
          const wait = (kind) =>
            new Promise((ok, bad) => {
              const timer = setTimeout(() => bad(Error('光追进程未响应')), kind === 'open' ? 5000 : 720000);
              ws['on' + kind] = () => {
                clearTimeout(timer);
                ok();
              };
              ws.onerror = ws.onclose = () => {
                clearTimeout(timer);
                bad(Error('本机光追通道已关闭'));
              };
            });
          await wait('open');
          let prev = null;
          globalThis.__mw3Sender = {
            async send(req) {
              const raw = await studio3.ray({ ...cfg, ...req });
              const buffer = cfg.patches ? Direct3.patch(prev, raw) : raw;
              prev = raw;
              const back = wait('message');
              ws.send(buffer);
              await back;
            },
            close() {
              prev = null;
              ws.close();
            },
          };
        },
        url,
        config
      );
      try {
        for (const req of frames) await page.evaluate((r) => globalThis.__mw3Sender.send(r), req);
      } finally {
        await page
          .evaluate(() => {
            globalThis.__mw3Sender?.close();
            delete globalThis.__mw3Sender;
          })
          .catch(() => {});
      }
      if (failure) throw failure;
      if (used !== frames.length) throw Error('传输的光追帧数量不符');
      return 'loopback';
    } catch (e) {
      if (used || failure) throw failure || e;
      console.warn('本机二进制通道不可用，改用浏览器管道', e.message);
    } finally {
      peer?.terminate();
      srv.close();
      await page.setOfflineMode(true);
    }
  }
  for (let req of frames) {
    const s = await page.evaluate(async (cfg) => StudioBake.base64(await studio3.ray(cfg)), {
      ...config,
      ...req,
    });
    await onframe(Buffer.from(s, 'base64'), req.frame, req.slice);
  }
  return 'cdp';
}
async function direct(page, source, info) {
  const {
    width,
    samples,
    adaptive,
    denoise = 'native',
    folder,
    packets,
    frames,
    tier = 'standard',
    exr = false,
    exrDirectory,
  } = source;
  const cinema = tier === 'cinema';
  if (!['standard', 'cinema'].includes(tier) || (exr && (!cinema || !exrDirectory)))
    throw Error('光追档位或 EXR 目录无效');
  const dir = source.destination || folder;
  fs.mkdirSync(dir, { recursive: true });
  if (frames.length) {
    const start = performance.now();
    const command = ['--stream', dir];
    if (exr) command.push('--exr-dir', exrDirectory);
    const env = { ...process.env };
    if (exr || packets || env.MINI_RAY_CACHE === 'off') delete env.MINI_RAY_CACHE;
    else if (source.reuseDirectory && !env.MINI_RAY_CACHE)
      env.MINI_RAY_CACHE = path.resolve(source.reuseDirectory);
    const child = spawn(exe, command, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let fail = null,
      errors = '',
      rx = '',
      done = 0,
      bytes = 0,
      sent = 0;
    let next;
    const complete = new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(Error('StudioRay ' + code + ' ' + errors.slice(-660)));
      });
    });
    complete.catch((err) => {
      fail = err;
      next?.();
    });
    child.stdin.on('error', (e) => {
      fail = e;
      next?.();
    });
    let tail = '',
      reused = 0;
    const measurements = [];
    const note = path.join(dir, 'cinema.json');
    let saved = 0;
    const indexed = Object.create(null);
    if (cinema && !packets && fs.existsSync(note)) {
      try {
        const older = JSON.parse(fs.readFileSync(note, 'utf8'));
        if (older && typeof older === 'object')
          for (const [id, x] of Object.entries(older))
            if (Number(id) === x?.frame && x.limit === samples && x.pixels === (width * width * 9) / 16)
              indexed[id] = x;
      } catch {}
    }
    function record() {
      // OK and statistics arrive on different pipes, possibly in reverse order.
      // Write only the intersection. A stopped movie keeps its verified counts.
      const through = Math.min(done, measurements.length);
      if (through <= saved) return;
      try {
        while (saved < through) {
          const r = measurements[saved++];
          indexed[r.frame] = r;
        }
        fs.writeFileSync(note + '.partial', JSON.stringify(indexed));
        fs.renameSync(note + '.partial', note);
      } catch (e) {
        fail = e;
        next?.();
      }
    }
    child.stderr.on('data', (data) => {
      const chunk = data.toString();
      errors = (errors + chunk).slice(-2600);
      const lines = (tail + chunk).split(/\r?\n/);
      tail = lines.pop();
      for (const line of lines) {
        if (line.startsWith('MW REUSE ')) reused++;
        if (line.startsWith('OIDN ')) console.log(line);
        if (!line.startsWith('CINEMA ')) continue;
        try {
          const r = JSON.parse(line.slice(7));
          if (
            r.frame !== frames[measurements.length] ||
            r.pixels !== (width * width * 9) / 16 ||
            r.limit !== samples ||
            r.depthLimit !== 12 ||
            !Number.isSafeInteger(r.totalRays) ||
            r.totalRays !== r.segments + r.shadow + r.skin + r.photonRays + r.volumeProbes + r.depthProbes ||
            (!adaptive && r.paths !== r.pixels * samples) ||
            r.paths > r.pixels * samples ||
            r.paths < r.pixels ||
            r.depthProbes !== (exr ? r.pixels : 0)
          )
            throw Error('电影级光追计数与任务不符');
          measurements.push(r);
          record();
        } catch (e) {
          fail = e;
          next?.();
        }
      }
    });
    child.stdout.on('data', (data) => {
      rx += data.toString();
      while (rx.includes('\n')) {
        let i = rx.indexOf('\n'),
          line = rx.slice(0, i).trim();
        rx = rx.slice(i + 1);
        if (line.startsWith('OK ')) {
          done = Number(line.slice(3));
          if (cinema) record();
          next?.();
          next = null;
          if (process.env.MINI_STUDIO_CANCEL || done === 1 || done % 10 === 0 || done === frames.length)
            console.log(
              'DXR',
              done,
              '/',
              frames.length,
              'frame',
              frames[done - 1],
              Math.round((performance.now() - start) / 100) / 10,
              's'
            );
        }
      }
    });
    let mode,
      unpacked = 0,
      deltas = 0;
    // Optional cooperative pacing for long batches. Read-only NVIDIA
    // telemetry. No fan, power or driver settings are modified.
    let nextThermal = 0,
      extra = 0,
      peakTemperature = 0,
      waited = 0;
    const target = Number(source.targetC) || 0;
    const pace = async () => {
      if (target >= 55 && target <= 85 && Date.now() >= nextThermal) {
        nextThermal = Date.now() + 6000;
        const temp = await new Promise((ok) => {
          require('node:child_process').execFile(
            'nvidia-smi',
            ['--query-gpu=temperature.gpu', '--format=csv,noheader,nounits'],
            { windowsHide: true, timeout: 2250 },
            (error, s) => ok(error ? 0 : Math.max(...s.trim().split(/\s+/).map(Number)))
          );
        });
        if (temp > 0 && temp < 140) {
          peakTemperature = Math.max(peakTemperature, temp);
          extra =
            temp >= target + 4
              ? 6000
              : temp > target
                ? Math.min(4500, 1600 + (temp - target) * 700)
                : temp === target
                  ? 650
                  : 0;
        } else nextThermal = Infinity;
      }
      const ms = Math.max(extra, Math.max(0, Math.min(5000, Number(source.restMs) || 0)));
      if (ms) {
        waited += ms;
        await new Promise((resolve) => setTimeout(resolve, ms));
      }
    };
    const patches = !packets && !process.env.MINI_FULL_PACKETS;
    const shutter = source.shutter ?? 0;
    const pieces = await page.evaluate((s, n) => Direct3.slices(s, n), shutter, samples);
    const stream = frames.flatMap((frame, i) =>
      Array.from({ length: pieces }, (_, slice) => ({
        frame,
        slice,
        resident: slice > 0 || (!packets && i > 0),
      }))
    );
    try {
      mode = await transfer(
        page,
        stream,
        { width, samples, adaptive, denoise, shutter, pieces, patches, tier, exr, fps: info.fps },
        async (data, frame, slice) => {
          if (fail) throw fail;
          if (process.env.MINI_STUDIO_CANCEL && fs.existsSync(process.env.MINI_STUDIO_CANCEL))
            throw Error('本机导出已停止');
          const rev = data.readUInt32LE(4);
          if ((data.readUInt32LE(28) & 48) !== ((cinema ? 16 : 0) | (exr ? 32 : 0)))
            throw Error('收到错误的光追档位或 EXR 选项');
          let bytesExpected = 512 + 24 * data.readUInt32LE(8) + 4 * data.readUInt32LE(12);
          if (rev === 3 && data.readFloatLE(47 * 4)) {
            const pages = data.readFloatLE(43 * 4);
            if (!Number.isInteger(pages) || pages < 1 || pages > 32) throw Error('角色纹理页数异常');
            const loc = bytesExpected + 16 * (pages - 1);
            bytesExpected += 4 * (data.readUInt32LE(loc) + data.readUInt32LE(loc + 4) ** 2);
          }
          const delta = patches && data.readUInt32LE(0) === 0x3344574d;
          if (delta) deltas++;
          unpacked += bytesExpected;
          if (
            (delta
              ? data.length < 520 || data.length > bytesExpected
              : bytesExpected !== data.length || data.readUInt32LE(0) !== 0x3352574d) ||
            frame !== data.readFloatLE(240) ||
            data.readUInt32LE(16) !== width ||
            frame > info.frames ||
            frame < 1
          )
            throw Error('光追帧内容与请求不同');
          if (
            (rev !== 3 && rev !== (pieces === 1 ? 1 : 2)) ||
            data.readUInt32LE(28) >>> 8 !== (pieces === 1 ? 0 : pieces | (slice << 4))
          )
            throw Error('快门子帧与请求不同');
          while (done < sent - 1 && !fail)
            await new Promise((ok) => {
              next = ok;
            });
          if (fail) throw fail;
          if (process.env.MINI_STUDIO_CANCEL && fs.existsSync(process.env.MINI_STUDIO_CANCEL))
            throw Error('本机导出已停止');
          if (packets) {
            const file = path.join(dir, 'f' + String(frame).padStart(4, '0') + '.mwrt');
            fs.writeFileSync(file + '.partial', data, { flag: slice ? 'a' : 'w' });
            if (slice === pieces - 1) fs.renameSync(file + '.partial', file);
          }
          if (!child.stdin.write(data)) await once(child.stdin, 'drain');
          if (slice === pieces - 1) {
            sent++;
            if ((target || source.restMs) && sent < frames.length) await pace();
          }
          bytes += data.length;
        }
      );
      child.stdin.end();
      await complete;
      if (fail) throw fail;
      if (done !== frames.length) throw Error('光追接收帧数有误');
    } finally {
      if (child.exitCode === null && !child.killed) child.kill();
    }
    info.direct = {
      transfer: mode,
      tier,
      exr,
      denoise,
      shutter,
      pieces,
      frames: done,
      reused,
      rendered: done - reused,
      seconds: (performance.now() - start) * 0.001,
      bytes,
      unpacked,
      deltas,
      adaptive: adaptive && samples >= 12,
      samples,
    };
    if (cinema) {
      if (measurements.length !== done || measurements.some((x) => x.slices !== pieces))
        throw Error('电影档统计不完整');
      // Cached counters describe the source PNG. Never bill those rays twice.
      const computed = measurements.filter((frame) => !frame.reused);
      if (computed.length !== done - reused) throw Error('电影档复用统计不一致');
      const totals = { depthLimit: 12 };
      for (const field of [
        'pixels',
        'paths',
        'segments',
        'shadow',
        'secondaryShadow',
        'skin',
        'volumeShadow',
        'water',
        'photonAttempts',
        'waterPhotons',
        'focusedPhotons',
        'photonRays',
        'volumeProbes',
        'depthProbes',
        'emitterSamples',
        'totalRays',
        'seconds',
      ])
        totals[field] = computed.reduce((n, x) => n + x[field], 0);
      totals.avgSpp = totals.pixels ? totals.paths / totals.pixels : 0;
      totals.avgSegments = totals.paths ? totals.segments / totals.paths : 0;
      info.direct.cinema = totals;
      info.direct.measuredFrames = Object.keys(indexed).length;
    }
    if (target || waited) info.direct.pacing = { target, peakTemperature, waitedMs: waited };
    console.log('StudioRay', JSON.stringify(info.direct));
  }
  if (source.sound) {
    const wav = await page.evaluate(
      async (n) => StudioBake.base64(await studio3.audio.wav(n)),
      (info.frames * 48000) / info.fps
    );
    fs.writeFileSync(path.join(dir, 'mix.wav'), Buffer.from(wav, 'base64'));
    fs.writeFileSync(
      path.join(dir, 'mix.cues.json'),
      JSON.stringify(await page.evaluate(() => studio3.audio.cues))
    );
  }
}
module.exports = { direct, transfer };
