'use strict';
// Local-only transport. Never evaluate a project as a script.
const fs = require('node:fs'),
  path = require('node:path'),
  { pathToFileURL } = require('node:url');
const source = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const browserRuntime = require('../../browser.cjs');
const write = (folder, file, data) => fs.writeFileSync(path.join(folder, file), data);
async function main() {
  const { html, folder, op, frames, output, width, samples, shutter, sound = true, fps = 30 } = source;
  const browser = await browserRuntime.launch({
    headless: true,
    protocolTimeout: 900000,
    args: [
      '--enable-gpu',
      '--use-angle=d3d11',
      '--mute-audio',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(100000);
    await page.setOfflineMode(true);
    await page.setViewport({ width: 1264, height: 792 });
    const errors = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.stack?.slice(0, 540) || e.message);
    });
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 520));
    });
    if (op === 'bake' || op === 'direct' || op === 'audit')
      await page.evaluateOnNewDocument(() => {
        globalThis.__mw3GeometryMode = true;
      });
    await page.goto(pathToFileURL(html).href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.miniWorld?.ready || window.previewFailure);
    if (op === 'check4') {
      const checks = await require('../studio4/checks.cjs').verify(page, folder, {
        screenshots: !!source.screenshots,
      });
      if (errors.length) throw Error(errors.join('\n'));
      write(folder, 'checks.json', JSON.stringify(checks, null, 2));
      return;
    }
    const info = await page.evaluate(async (fps) => {
      if (window.previewFailure) throw Error(window.previewFailure);
      const app = window.studio3,
        stage = app.stage;
      await miniWorld.choose(false);
      return {
        frames: Media3.frames(stage, fps),
        source: stage.doc.frames,
        fps,
        events: stage.events.length,
        actors: stage.actors.length,
        title: stage.doc.name,
        stats: stage.data.scene.stats,
      };
    }, fps);
    console.log(
      'Shot',
      info.title,
      info.frames,
      'frames',
      info.actors,
      'actors',
      info.events,
      'cues / contacts'
    );
    if (op === 'audit') {
      const report = await page.evaluate((verbose) => studio4.audit(verbose), !!source.verbose);
      if (source.mesh)
        report.mesh = await page.evaluate((rate) => studio4.scan({ rate }), source.substeps || 1);
      if (source.cloth)
        report.cloth = await page.evaluate((rate) => studio4.garments({ rate }), source.substeps || 1);
      write(folder, 'audit.json', JSON.stringify(report));
    }
    if (op === 'direct') await require('./rays.cjs').direct(page, source, info);
    if (op === 'bake') {
      const packets = await page.evaluate(async (useSound) => {
        const value = await StudioBake.extract(studio3.stage, useSound ? studio3.audio : null);
        const exports = {};
        const add = (name, v, binary = false) => {
          exports[name] = binary ? v : StudioBake.jsonData(v);
        };
        const { sets, actors, scene, sound, doc, events, ...meta } = value;
        if (sound) add('mix.wav', sound, true);
        add('scene.json', scene);
        add('events.json', events);
        add('scene.mw3.json', doc);
        add('camera.json', { lens: meta.lens });
        add('shot.json', { ...meta, lens: null, sets: sets.length, actors: actors.length });
        for (let i = 0; i < sets.length; i++) add('geometry-' + i + '.json', sets[i]);
        for (let i = 0; i < actors.length; i++) {
          add('actor-' + i + '.json', actors[i]);
          if (actors[i].external)
            add(
              'model-' + i + '.bin',
              StudioBake.base64(new Uint8Array(await studio3.stage.meshBuffers.get(actors[i].model))),
              true
            );
        }
        window.byName = exports;
        return Object.entries(exports).map(([k, v]) => [k, v.length]);
      }, sound);
      for (const [file, len] of packets) {
        if (!/^[a-zA-Z0-9.-]+$/.test(file) || file.includes('..')) throw Error('Invalid packet name');
        const target = path.join(folder, file),
          fd = fs.openSync(target, 'w');
        try {
          for (let i = 0; i < len; i += 3145728) {
            const s = await page.evaluate((k, a) => byName[k].slice(a, a + 3145728), file, i);
            fs.writeFileSync(fd, Buffer.from(s, file.endsWith('.json') ? 'utf-8' : 'base64'));
          }
        } finally {
          fs.closeSync(fd);
        }
        await page.evaluate((k) => delete byName[k], file);
      }
    }
    if (op === 'mp4') {
      let bytes = 0;
      const writer = fs.openSync(output, 'wx');
      try {
        await page.exposeFunction('writeChunk', (data) => {
          const packet = Buffer.from(data, 'base64');
          fs.writeFileSync(writer, packet);
          bytes += packet.length;
        });
        await page.exposeFunction('reportDone', (n) => console.log('Encoded', n, '/', info.frames));
        info.media = await page.evaluate(
          async (arg) => {
            const task = {},
              s = studio3;
            const movie = await Media3.encode({
              stage: s.stage,
              fps: arg.fps,
              audio: arg.sound ? s.audio : null,
              width: arg.width,
              samples: arg.samples,
              shutter: arg.shutter ?? s.doc.effects.shutter,
              task,
              report: (i) => {
                if (i === 1 || i % 60 === 0) reportDone(i);
              },
            });
            async function channel(file) {
              for (let i = 0; i < file.size; i += 3145728)
                await writeChunk(
                  StudioBake.base64(new Uint8Array(await file.slice(i, i + 3145728).arrayBuffer()))
                );
            }
            await channel(movie);
            return task.stats;
          },
          { sound, width, samples, shutter, fps }
        );
        info.bytes = bytes;
      } finally {
        fs.closeSync(writer);
      }
      if (sound) {
        const wav = await page.evaluate(
          async (n) => StudioBake.base64(await studio3.audio.wav(n)),
          (info.frames * 48000) / fps
        );
        write(folder, 'mix.wav', Buffer.from(wav, 'base64'));
        write(folder, 'mix.cues.json', JSON.stringify(await page.evaluate(() => studio3.audio.cues)));
      }
    }
    if (op === 'reel4' && sound) {
      const wav = await page.evaluate(
        async (n) => StudioBake.base64(await studio4.audio.wav(n)),
        (info.frames * 48000) / fps
      );
      write(source.destination, 'mix.wav', Buffer.from(wav, 'base64'));
      write(
        source.destination,
        'mix.cues.json',
        JSON.stringify(await page.evaluate(() => studio4.audio.cues))
      );
    }
    if (op === 'preview' || op === 'reel4')
      for (let f of frames || []) {
        if (f <= 0 || f > info.frames || !Number.isInteger(f)) throw Error('frame out of range ' + f);
        const result = await page.evaluate(
          (f, w, n, s, rate) => {
            const stage = studio3.stage;
            const c = stage.capture(f - 1, w, (w * 9) / 16, n, s ?? 0, rate);
            if (stage.world.g.getError()) throw Error('WebGL preview failed');
            return c.toDataURL().split(',')[1];
          },
          f,
          width,
          samples,
          shutter,
          fps
        );
        write(
          op === 'reel4' ? source.destination : folder,
          'f' + String(f).padStart(4, '0') + '.png',
          Buffer.from(result, 'base64')
        );
      }
    if (errors.length) throw Error(errors.join('\n'));
    write(folder, 'snapshot.json', JSON.stringify(info));
    console.log('Ready', op, folder);
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
