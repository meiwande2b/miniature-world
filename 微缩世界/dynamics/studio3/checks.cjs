'use strict';
// Runs against the actual compiled editor. No test-only shader, physics stub
// or remote JavaScript. Exit nonzero on the first broken contract.
const fs = require('node:fs'),
  path = require('node:path'),
  { pathToFileURL } = require('node:url');
const [file, folder] = process.argv.slice(2);
const browserRuntime = require('../../browser.cjs');
async function check() {
  const browser = await browserRuntime.launch({
    headless: true,
    protocolTimeout: 180000,
    args: ['--enable-gpu', '--use-angle=d3d11', '--mute-audio'],
  });
  const failures = [];
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(95000);
    await p.setOfflineMode(true);
    await p.setViewport({ width: 1360, height: 820 });
    p.on('pageerror', (q) => failures.push(q.message));
    p.on('console', (m) => {
      if (m.type() === 'error') failures.push(m.text().slice(0, 450));
    });
    await p.goto(pathToFileURL(file).href, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window.studio3?.state.ready || window.previewFailure);
    const data = await p.evaluate(async () => {
      if (window.previewFailure) throw Error(window.previewFailure);
      const assert = (v, reason) => {
        if (!v) throw Error(reason);
      };
      const api = studio3,
        s = api.stage,
        g = s.world.g;
      const result = { presets: [], cues: 0 },
        p = Studio3.preset;
      api.pause();
      assert(document.getElementById('importModel').hidden, 'unexpected local bridge');
      const signature = (b) => {
        const v = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
        let h = 0x1234abcd;
        for (let k = 0; k < v.length; k++) h = (Math.imul(h, 65599) ^ v[k]) >>> 0;
        return h;
      };
      function image(n) {
        const c = s.capture(n, 416, 234, 1, 0),
          a = new Uint8Array(c.width * c.height * 4);
        g.readPixels(0, 0, c.width, c.height, g.RGBA, g.UNSIGNED_BYTE, a);
        let hi = 0,
          lo = 255;
        for (let j = 0; j < a.length; j += 92) {
          hi = Math.max(a[j], hi);
          lo = Math.min(a[j], lo);
        }
        assert(hi - lo > 12 && g.getError() === 0, 'empty image or WebGL error in ' + s.doc.preset);
        return signature(a);
      }
      for (let k of Object.keys(Studio3.presets)) {
        let d = p(k);
        await api.open(d);
        let q = s.data.scene;
        assert(s.clock.frames === d.frames, 'bad clock ' + k);
        const pixels = new Set([image(0), image(Math.floor(d.frames * 0.48)), image(d.frames - 1)]);
        if (k !== 'blank') assert(pixels.size > 1, 'no motion in ' + k);
        let wav = await api.audio.wav();
        assert(wav.byteLength === 44 + d.frames * 6400, 'wrong PCM length ' + k);
        for (let actor of s.actors)
          for (let field of ['root', 'q', 'track', 'shapes'])
            assert(actor.clip.solved[field].every(Number.isFinite), 'non-finite pose ' + k);
        for (let f of [...s.data.fields, ...(s.data.cloths || [])])
          assert(f.packed.every(Number.isFinite), 'invalid field ' + k);
        assert(
          s.events.every((e) => Number.isFinite(e.second)),
          'invalid event'
        );
        if (k === 'pier')
          assert(
            s.actors[0].metrics?.mode === 'fall' && s.events.some((e) => e.type === 'regain'),
            'recovery missing'
          );
        if (k === 'soil') {
          const a = Terrain3.report(s);
          assert(parseFloat(a['测量球下沉']) > 1 && parseFloat(a['鞋印']) > 0, 'terrain was not deformed');
          result.soil = a;
        }
        if (k === 'duo')
          assert(s.actors.length === 2 && s.actors[0].clip.load, 'two-person constraints missing');
        if (k === 'tower') assert(q.stats.released > 0, 'no cascade');
        if (k === 'tank') assert(s.data.fields.length && q.stats.water[0].bodies.length, 'no coupling');
        if (k === 'sail') assert(s.data.cloths.length && q.stats.cloths[0].touches, 'no textile response');
        if (k === 'relay')
          assert(s.data.fields.length && s.events.some((e) => e.type === 'splash'), 'dry contact');
        result.presets.push([k, d.frames, s.actors.length, s.events.length]);
        result.cues += api.audio.cues.length;
      }
      let d = p('pier');
      d.stage.strength = 2;
      await api.open(d);
      assert(!s.data.scene.stats.released, 'high-capacity deck broke');
      d = p('pier');
      d.units[0].position[1] = 2;
      await api.open(d);
      assert(!s.input.loads.length && !s.data.scene.stats.released, 'missed deck loaded');
      d = p('soil');
      d.stage.mass = 0;
      await api.open(d);
      assert(parseFloat(Terrain3.report(s)['测量球下沉']) < 0.5, 'unloaded terrain collapsed');
      d.units = [];
      await api.open(d);
      assert(!parseFloat(Terrain3.report(s)['鞋印']), 'orphan footprints');
      d = p('pier');
      d.stage.water = true;
      d.tempo = { center: 1.9, rate: 0.415, width: 0.54, fade: 0.164 };
      await api.open(d);
      assert(
        s.events.some((e) => e.type === 'splash'),
        'deck missed water'
      );
      let prev = signature(s.data.fields[0].packed),
        sign = signature(s.actors[0].clip.solved.q);
      result.tempo = d.tempo;
      result.samples = Array.from({ length: s.clock.frames }, (_, i) => s.clock.physical(i / 30) * 30);
      assert((await api.audio.wav()).length === 44 + 6400 * s.clock.frames, 'retimed sound length');
      let copy = JSON.parse(JSON.stringify(d));
      await api.open(p('tank'));
      await api.open(copy);
      assert(
        s.data.cached &&
          signature(s.data.fields[0].packed) === prev &&
          signature(s.actors[0].clip.solved.q) === sign,
        'restore drift'
      );
      const original = s.actors[0].clip;
      const a = copy.units[0],
        part = a.shots[0];
      a.shots.push({ ...part, id: 'cut', from: 42, at: 42, turn: 0, blend: 0, frames: part.frames - 42 });
      part.frames = 42;
      await api.open(copy);
      assert(
        signature(s.actors[0].clip.solved.q) === sign && signature(s.data.fields[0].packed) === prev,
        'split changed body or water'
      );
      let at = Studio3.makeShot('walk');
      at.speed = 0.875;
      let n = 37;
      let pair = [
        { ...at, frames: n },
        { ...at, at: n, from: n * at.speed, frames: at.frames - n, blend: 0 },
      ];
      assert(Motion3.compact(pair).length === 1, 'fractional trim');
      const b = await api.ray({ width: 512, frame: 75, samples: 16, adaptive: true }),
        h = new Uint32Array(b.buffer, 0, 8);
      const m = new Float32Array(b.buffer, 0, 128);
      let bytes = 512 + 24 * h[2] + 4 * h[3];
      if (h[1] === 3) {
        assert(m[43] > 0 && m[43] <= 32 && m[47] === 1, 'native textures missing');
        const offset = new Uint32Array(b.buffer, bytes);
        let n = m[43] * 4;
        for (let j = 0; j < m[43]; j++) {
          assert(offset[4 * j] === n, 'invalid texture offset');
          n += offset[4 * j + 1] ** 2;
        }
        bytes += 4 * n;
      }
      assert(
        h[0] === 0x3352574d && h[7] === 1 && h[2] > 1000 && h[3] % 3 === 0 && b.length === bytes,
        'bad native packet'
      );
      result.packet = StudioBake.base64(b);
      result.triangles = h[3] / 3;
      const movie = await api.ray({
        width: 512,
        frame: 75,
        samples: 192,
        tier: 'cinema',
        exr: true,
        denoise: 'film',
      });
      const hdr = new Uint32Array(movie.buffer, 0, 8);
      assert(hdr[6] === 192 && hdr[7] === 54 && movie.length === b.length, 'cinema bits or geometry changed');
      assert(
        signature(movie.subarray(512)) === signature(b.subarray(512)),
        'different mesh between integrators'
      );
      assert(!g.getError(), 'GL error after direct readback');
      image(78);
      // The camera, support mask and pose layers are part of the production
      // evaluation, including in an offline build loaded from a local file.
      let gait = p('blank'),
        walker = Studio3.actor('crew', 'walk', [0, 0, 0], '过渡测试');
      walker.id = 'joinTest';
      walker.shots[0].frames = 70;
      walker.shots.push({ ...Studio3.makeShot('jump', 70), frames: 74 });
      gait.units = [walker];
      gait.frames = 144;
      gait.camera.anchor = walker.id;
      gait.camera.framing = 'body';
      walker.articulation = 0.7;
      await api.open(gait);
      const actor = s.actors[0],
        joined = actor.clip,
        join = joined.info.transitions[0];
      assert(join.start < 70 && join.end > 70 && !!actor.metrics?.articulation, 'missing body or transition');
      assert(
        joined.events.some((e) => e.type === 'footstep' && e.source === 'transition'),
        'missing joined footfall'
      );
      const table = new PoseRows(joined, actor.body.rig);
      let plantFrames = 0,
        slip = 0,
        air = 0;
      for (let f = join.start + 1; f < join.end; f++) {
        let supported = false;
        for (let side of ['l', 'r']) {
          const on = joined.info.support[side].find(([x, z]) => x <= f && f < z);
          if (!on) continue;
          supported = true;
          if (on[0] >= f) continue;
          plantFrames++;
          const before = table.read(f - 1)('foot_' + side),
            after = table.read(f)('foot_' + side);
          // A rolling heel can translate the ankle slightly.
          slip = Math.max(slip, Studio3.length(Studio3.sub(after.p, before.p)));
        }
        if (!supported) air++;
      }
      assert(plantFrames > 6 && slip < 0.035 && air === 0, 'unexpected step slide or unsupported bridge');
      result.motion = { plantFrames, slip, air };
      const composed = s.camera(71),
        recorded = s.keyPose(71);
      assert(
        Studio3.length(Studio3.sub(s.camera(71, recorded).eye, composed.eye)) < 0.0001,
        'recorded camera jumped'
      );
      const front = p('portrait');
      await api.open(front);
      const cam = s.seek(151);
      s.seek(0);
      const again = s.seek(151);
      assert(
        cam.focus > 0 &&
          Math.abs(cam.focus - again.focus) < 0.0001 &&
          Studio3.length(Studio3.sub(cam.eye, again.eye)) < 0.0001,
        'focus changed on seek'
      );
      assert(
        Direct3.slices(0.25, 32) === 3 && Direct3.slices(1, 48) === 5 && Direct3.slices(0, 16) === 1,
        'shutter count'
      );
      for (const fault of [
        (x) => (x.sound.fx = NaN),
        (x) => (x.sound.space = -2),
        (x) => (x.camera.framing = 'bad'),
        (x) => (x.units[0].articulation = 2),
        (x) => (x.effects.ao = Infinity),
        (x) => (x.units[0].id = 'camera'),
        (x) => (x.camera.dist = 0),
        (x) => (x.units[1].mode = 'unknown'),
      ]) {
        let bad = p('pier');
        fault(bad);
        let threw = false;
        try {
          Studio3.validate(bad);
        } catch {
          threw = true;
        }
        assert(threw, 'bad project accepted');
      }
      return result;
    });
    if (failures.length) throw Error(failures.join('\n'));
    const { packet, ...stats } = data;
    fs.writeFileSync(path.join(folder, 'frame.mwrt'), Buffer.from(packet, 'base64'));
    fs.writeFileSync(path.join(folder, 'checks.json'), JSON.stringify(stats));
    console.log(
      'PASS browser',
      stats.presets.length,
      'presets',
      stats.cues,
      'sounds',
      stats.triangles,
      'triangles'
    );
  } finally {
    await browser.close();
  }
}
check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
