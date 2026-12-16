'use strict';
// Encode a deterministic animation by walking the actual WebGL scene. Real-time screen recording is not used.
const fs = require('node:fs'),
  path = require('node:path'),
  { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process'),
  { once } = require('node:events');
const here = __dirname,
  web = path.resolve(here, '../WebGL2');
const browserRuntime = require('./browser.cjs');
const { captureFrames } = require(path.join(web, 'capture-frames.cjs'));
async function draw(job) {
  const file = path.resolve(job.html);
  if (!fs.existsSync(file)) throw Error('Missing WebGL take');
  const browser = await browserRuntime.launch({
    headless: true,
    protocolTimeout: 600000,
    args: [
      '--enable-gpu',
      '--use-angle=d3d11',
      '--mute-audio',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
    ],
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(120000);
    page.on('pageerror', (e) => console.error(String(e).slice(0, 800)));
    await page.goto(pathToFileURL(file).href, { waitUntil: 'domcontentloaded' });
    const { width, height, samples = 2, shutter = 0.32 } = job;
    if (width % 2 || height % 2 || samples < 1 || samples > 8)
      throw Error('Use even image dimensions and 1–8 samples');
    const facts = await page.evaluate(
      async (options) => {
        const m = window.miniWorld;
        if (!m) throw Error('Viewer not initialized');
        if (m.watching) await m.choose(false);
        const until = performance.now() + 45000;
        while (!m.ready && !window.previewFailure && performance.now() < until)
          await new Promise((r) => setTimeout(r, 60));
        if (!m.ready) throw Error(window.previewFailure || 'Timed out waiting for renderer');
        const r = m.render,
          g = r.g,
          { samples, width, height, shutter } = options;
        const { fps, frames: count } = r.meta;
        window.studio = {
          capture: (t, w = width, h = height) => r.capture(Math.round(t * fps), w, h, samples, shutter),
        };
        window.studio.capture(0);
        g.finish();
        const err = g.getError();
        if (err) throw Error('WebGL initialization ' + err);
        const config = {
          codec: width * height > 1920 * 1080 ? 'avc1.640034' : 'avc1.64002a',
          width,
          height,
          framerate: fps,
          bitrate: Math.round(Math.max(12000000, width * height * fps * 0.52)),
          hardwareAcceleration: 'prefer-hardware',
          latencyMode: 'quality',
          avc: { format: 'annexb' },
        };
        const available =
          globalThis.VideoEncoder && (await VideoEncoder.isConfigSupported(config).catch(() => null));
        return { fps, count, hardware: !!available?.supported, config };
      },
      { width, height, samples, shutter }
    );
    const { fps, count, config } = facts;
    if (job.count != null && (job.count !== count || job.fps !== fps))
      throw Error('Preview timeline changed. Rebuild the viewer.');
    if (job.stills) {
      for (const [frame, output] of Object.entries(job.stills)) {
        if (+frame < 1 || +frame > count) throw Error('Frame outside take ' + frame);
        const png = await page.evaluate(
          (t) => {
            const c = studio.capture(t);
            const r = miniWorld.render.g.getError();
            if (r) throw Error('GPU error ' + r);
            return c.toDataURL('image/png').split(',')[1];
          },
          (+frame - 1) / fps
        );
        fs.writeFileSync(output, Buffer.from(png, 'base64'));
        console.log('WebGL', frame, output);
      }
    }
    if (!job.output) return;
    const dst = job.output;
    const stream = (annex) => {
      const cmd = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y'];
      if (annex) cmd.push('-fflags', '+genpts', '-framerate', String(fps), '-f', 'h264', '-i', 'pipe:0');
      else cmd.push('-f', 'image2pipe', '-framerate', String(fps), '-vcodec', 'mjpeg', '-i', 'pipe:0');
      if (job.audio) cmd.push('-i', job.audio, '-map', '0:v', '-map', '1:a:0');
      else cmd.push('-map', '0:v:0', '-an');
      if (annex)
        cmd.push(
          '-c:v',
          'copy',
          '-bsf:v',
          'setts=ts=N/(' + fps + '*TB):duration=1/(' + fps + '*TB)',
          '-video_track_timescale',
          String(Math.round(fps * 1000))
        );
      else
        cmd.push(
          '-vf',
          'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p',
          '-color_primaries',
          'bt709',
          '-colorspace',
          'bt709',
          '-color_trc',
          'bt709',
          '-c:v',
          'libx264',
          '-threads',
          '5',
          '-preset',
          'fast',
          '-crf',
          '15'
        );
      if (job.audio) cmd.push('-c:a', 'aac', '-b:a', '256k', '-ar', '48000');
      cmd.push('-t', String(count / fps), '-movflags', '+faststart', dst);
      let failed;
      const sp = spawn('ffmpeg', cmd, { windowsHide: true, stdio: ['pipe', 'inherit', 'inherit'] });
      const closed = once(sp, 'close');
      sp.stdin.on('error', (e) => (failed = e));
      return {
        async write(data) {
          if (failed) throw failed;
          if (!sp.stdin.write(data)) await once(sp.stdin, 'drain');
        },
        async end() {
          sp.stdin.end();
          let [code] = await closed;
          if (code || failed) throw failed || Error('FFmpeg failed ' + code);
        },
        async abort() {
          sp.stdin.destroy();
          sp.kill();
          await closed.catch(() => {});
        },
      };
    };
    let result = false;
    if (facts.hardware && !job.cpu) {
      const enc = stream(true);
      let received = 0;
      try {
        await page.exposeFunction('sendAU', async (encoded) => {
          const chunk = Buffer.from(encoded, 'base64');
          await enc.write(chunk);
          if (++received % 100 === 0) console.log('VideoEncoder ' + received + '/' + count);
        });
        await page.evaluate(async ({ fps, count, config }) => {
          let error = null,
            n = 0,
            sent = Promise.resolve();
          const hardware = new VideoEncoder({
            output: (chunk) => {
              if (chunk.timestamp !== Math.round((n * 1e6) / fps)) {
                error = Error('Reordered frame ' + n);
                return;
              }
              const b = new Uint8Array(chunk.byteLength);
              chunk.copyTo(b);
              n++;
              let payload = '';
              if (b.toBase64) payload = b.toBase64();
              else {
                for (let i = 0; i < b.length; i += 24576)
                  payload += btoa(String.fromCharCode(...b.subarray(i, i + 24576)));
              }
              sent = sent.then(() => window.sendAU(payload));
            },
            error: (e) => {
              error = e;
            },
          });
          hardware.configure(config);
          const gl = miniWorld.render.g;
          for (let i = 0; i < count; i++) {
            if (error) throw error;
            const t = Math.round((i * 1e6) / fps),
              f = new VideoFrame(studio.capture(i / fps), {
                timestamp: t,
                duration: Math.round(((i + 1) * 1e6) / fps) - t,
              });
            hardware.encode(f, { keyFrame: i % (2 * fps) === 0 });
            f.close();
            if (hardware.encodeQueueSize > 4)
              await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(Error('Encoder queue blocked')), 12000);
                hardware.addEventListener(
                  'dequeue',
                  () => {
                    clearTimeout(timer);
                    resolve();
                  },
                  { once: true }
                );
              });
            if (i % 24 === 23) {
              await sent;
              const err = gl.getError();
              if (err || gl.isContextLost()) throw Error('WebGL error ' + err);
            }
          }
          await hardware.flush();
          await sent;
          hardware.close();
          if (error || n !== count) throw error || Error(n + '/' + count + ' video frames');
        }, facts);
        await enc.end();
        result = true;
      } catch (e) {
        await enc.abort();
        console.warn('Switching to ordered frame pipe', e.message.slice(0, 240));
      }
    }
    if (!result) {
      const enc = stream(false);
      let n = 0;
      try {
        await captureFrames(page, { count, fps, width, height }, async (data) => {
          await enc.write(data);
          if (++n % 100 === 0) console.log('Frame pipe ' + n + '/' + count);
        });
        await enc.end();
      } catch (err) {
        await enc.abort();
        throw err;
      }
    }
    console.log(
      'Rendered',
      count,
      'frames',
      width,
      height,
      samples,
      'spp',
      result ? 'WebCodecs H.264' : 'FFmpeg H.264'
    );
  } finally {
    await browser.close();
  }
}
module.exports = { draw };
if (require.main === module) {
  const value = process.argv[2];
  draw(JSON.parse(value.startsWith('@') ? fs.readFileSync(value.slice(1), 'utf8') : value)).catch((e) => {
    console.error(e.stack.slice(-1800));
    process.exitCode = 1;
  });
}
