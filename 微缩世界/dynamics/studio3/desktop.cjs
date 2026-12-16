'use strict';
// Editing is entirely local. The only privileged operations create a 3D asset
// or render an evaluated project. No file names from a project are executed.
const path = require('node:path'),
  fs = require('node:fs'),
  crypto = require('node:crypto'),
  { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const browserRuntime = require('../../browser.cjs');
const engine = path.resolve(__dirname, '../..');
const { python, html, out, assets, work, cache } = config;
const here = pathToFileURL(html).href;
const tool = path.join(engine, 'shoot.py');
const safe = (s) =>
  String(s)
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .slice(0, 55)
    .replace(/[. ]+$/, '') || '场景';
const now = () => new Date().toISOString().replace(/\D/g, '').slice(2, 17);
const uid = () => crypto.randomBytes(7).toString('hex');
const model = (id) => {
  if (!/^model-[a-f0-9]{12}$/.test(id)) throw Error('角色编号无效');
  return path.join(assets, id + '.bin');
};
function invoke(argv, notify, cancel, executable = null) {
  return new Promise((ok, bad) => {
    let last = '';
    const env = { ...process.env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' };
    if (cancel) env.MINI_STUDIO_CANCEL = cancel;
    const child = spawn(executable || python, executable ? argv : ['-u', ...argv], {
      shell: false,
      windowsHide: true,
      env,
      cwd: engine,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const progress = notify && require('./progress.cjs').monitor(notify);
    const output = (chunk) => {
      if (config.check) process.stdout.write(chunk);
      last = (last + chunk).slice(-3500);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      output(chunk);
      if (progress) progress(chunk);
    });
    child.stderr.on('data', output);
    child.on('error', bad);
    child.on('close', (rc) => {
      if (!rc) return ok();
      if (cancel && fs.existsSync(cancel)) return bad(Error('渲染已停止，完成的帧会保留'));
      const data = last.trim().split(/\r?\n/);
      const msg =
        data.find((x) =>
          /^(?:导入失败|ValueError|FileNotFoundError|Error:|RuntimeError:|StudioRay:)/.test(x)
        ) ||
        data.at(-1) ||
        '本机任务失败';
      bad(Error(msg.slice(0, 300)));
    });
  });
}
async function main() {
  const browser = await browserRuntime.launch({
    headless: !!config.check,
    defaultViewport: config.check ? { width: 1460, height: 880 } : null,
    protocolTimeout: 900000,
    args: [
      '--enable-gpu',
      config.motion ? '--use-angle=swiftshader' : '--use-angle=d3d11',
      '--no-first-run',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      ...(config.check ? ['--mute-audio'] : ['--app=about:blank', '--start-maximized']),
    ],
  });
  let busy = false,
    upload = null,
    cancelled = null,
    jobRunning = false,
    workDone = null,
    proof = null;
  const stop = () => {
    if (cancelled) fs.writeFileSync(cancelled, '1');
  };
  try {
    const page = (await browser.pages())[0] || (await browser.newPage());
    page.setDefaultTimeout(120000);
    const recovery = path.join(config.check ? out : cache, 'last-edit.mw' + config.major + '.json');
    if (fs.existsSync(recovery) && fs.statSync(recovery).size < 8000000) {
      try {
        const state = JSON.parse(fs.readFileSync(recovery, 'utf8'));
        if (state.version === config.major && state.format === 'MiniatureStudio')
          await page.evaluateOnNewDocument((s) => {
            globalThis.__mwLastProject = s;
          }, state);
      } catch {}
    }
    const notify = (value) =>
      page
        .evaluate((x) => window.dispatchEvent(new CustomEvent('mw3-status', { detail: x })), value)
        .catch(() => {});
    page.on('pageerror', (e) => console.error('Editor', e.message));
    const assertOrigin = () => {
      if (page.url() !== here) throw Error('只允许当前的本机工作室调用');
    };
    await page.setOfflineMode(true);
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      if (req.isInterceptResolutionHandled()) return;
      const href = req.url();
      if (href === here || /^(blob:|data:|about:)/.test(href)) req.continue().catch(() => {});
      else req.abort().catch(() => {});
    });
    const dev = await page.createCDPSession();
    await dev.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: out });
    async function readModel(id) {
      const file = model(id);
      if (!fs.existsSync(file)) throw Error('找不到对应的角色包，请先导入原始 GLB 或 BIN');
      const json = path.join(work, uid() + '.json');
      await invoke(['-m', 'dynamics.studio3.desktop', file, cache, json]);
      return JSON.parse(fs.readFileSync(json, 'utf8'));
    }
    async function render(input) {
      const { doc, op, width, samples, adaptive, sound, denoise, tier = 'standard', exr = false } = input;
      if (!['standard', 'cinema'].includes(tier) || typeof exr !== 'boolean' || (exr && tier !== 'cinema'))
        throw Error('光追档位或 EXR 选项无效');
      if (!['native', 'oidn', 'film'].includes(denoise)) throw Error('降噪选项无效');
      if (!['still', 'movie', 'blend', 'offline', 'cycles'].includes(op)) throw Error('未知本机任务');
      if (
        doc?.format !== 'MiniatureStudio' ||
        doc.version !== config.major ||
        !Array.isArray(doc.units) ||
        doc.units.length > 128
      )
        throw Error('工程格式无效');
      if (
        ![1920, 1280, 2560, 3840].includes(width) ||
        !(tier === 'cinema' ? [64, 128, 192, 256, 512, 1024] : [12, 32, 64, 128]).includes(samples)
      )
        throw Error('本机画质参数无效');
      if (!Number.isInteger(doc.frame) || doc.frame < 0 || doc.frame >= 16000)
        throw Error('请选择有效的帧号');
      const fps = input.fps ?? 30;
      if (!(config.major === 4 ? [24, 30, 48, 60] : [30]).includes(fps)) throw Error('帧率无效');
      const raw = JSON.stringify(doc);
      if (Buffer.byteLength(raw) > 8000000) throw Error('工程过大');
      const fingerprint = { ...doc, frame: 0 };
      if (op === 'movie') delete fingerprint.sound;
      const slug = now() + ' · ' + safe(doc.name),
        id = crypto.createHash('sha256').update(JSON.stringify(fingerprint)).digest('hex').slice(0, 25);
      const pathOut = path.join(out, slug);
      fs.mkdirSync(pathOut);
      const source = path.join(pathOut, '镜头.mw' + config.major + '.json');
      fs.writeFileSync(source, raw, { flag: 'wx' });
      const refs = Array.from(
        new Set(
          doc.units
            .filter((v) => v.kind === 'human' && String(v.model).startsWith('model-'))
            .map((u) => u.model)
        )
      );
      const options = ['--cache', cache];
      for (let id of refs) {
        const f = model(id);
        if (!fs.existsSync(f)) throw Error('请先导入工程使用的角色');
        options.push('--avatar', f);
      }
      let produced;
      let cmd = [tool, config.command];
      if (op === 'offline') {
        produced = path.join(pathOut, '离线编辑器.html');
        cmd.push('build', '--project', source, '--out', produced);
      } else if (op === 'cycles') {
        produced = path.join(pathOut, 'Cycles 光追.mp4');
        cmd.push(
          'render',
          source,
          '--out',
          produced,
          '--backend',
          'AUTO',
          '--width',
          String(width),
          '--samples',
          String(samples),
          '--work',
          path.join(cache, 'cycles', id)
        );
        if (!sound) cmd.push('--mute');
      } else if (op === 'blend') {
        const folder = path.join(pathOut, 'Blender');
        produced = path.join(folder, 'stage.blend');
        cmd.push('bake', source, '--out', folder, '--detail', '1');
        if (!sound) cmd.push('--mute');
      } else {
        if (op === 'still') {
          const directory = path.join(pathOut, 'DXR');
          produced = path.join(directory, 'f' + String(doc.frame + 1).padStart(4, '0') + '.png');
          cmd.push('preview', source, '--out', directory, '--frames', String(doc.frame + 1), '--packets');
        } else {
          cancelled = path.join(work, 'stop-' + uid());
          const output = path.join(pathOut, tier === 'cinema' ? '电影级光追.mp4' : '原生光追.mp4');
          produced = output;
          cmd.push('render', source, '--out', output, '--work', path.join(cache, 'movies', id));
          if (config.major === 4) cmd.push('--fps', String(fps));
          if (!sound) cmd.push('--mute');
        }
        cmd.push(
          '--backend',
          'DXR',
          '--tier',
          tier,
          '--width',
          String(width),
          '--samples',
          String(samples),
          '--denoise',
          denoise
        );
        if (exr) cmd.push('--exr');
        if (input.shutter) {
          if (!Number.isFinite(input.shutter) || input.shutter < 0 || input.shutter > 2)
            throw Error('运动快门无效');
          cmd.push('--shutter', String(input.shutter));
        } else cmd.push('--shutter', '0');
        if (adaptive) cmd.push('--adaptive');
      }
      await invoke([...cmd, ...options], notify, cancelled);
      if (!fs.existsSync(produced) || !fs.statSync(produced).size) throw Error('未生成完整文件');
      const result = { path: produced };
      // Return only the PNG written by this invocation. No file name supplied
      // by a web page is ever read back.
      if (op === 'still' && fs.statSync(produced).size <= 40 * 1024 * 1024) {
        result.png = fs.readFileSync(produced).toString('base64');
        proof = null;
        if (tier === 'cinema') {
          const prefix = produced.slice(0, -4);
          const info = JSON.parse(fs.readFileSync(path.join(path.dirname(produced), 'direct.json'), 'utf8'));
          result.cinema = info.cinema;
          result.proofToken = uid();
          proof = {
            token: result.proofToken,
            packet: prefix + '.mwrt',
            png: prefix + '-standard.png',
            hdr: exr ? prefix + '.exr' : null,
            ready: false,
          };
        }
      }
      return result;
    }
    async function bridge(req) {
      assertOrigin();
      if (req.op === 'stop') {
        stop();
        return true;
      }
      if (req.op === 'remember') {
        if (req.doc?.format !== 'MiniatureStudio' || req.doc.version !== config.major)
          throw Error('项目数据无效');
        const raw = JSON.stringify(req.doc);
        if (Buffer.byteLength(raw) > 8000000) throw Error('工程超出本机恢复容量');
        const tmp = recovery + '.' + uid() + '.tmp';
        fs.writeFileSync(tmp, raw, { flag: 'wx' });
        fs.renameSync(tmp, recovery);
        return true;
      }
      if (busy) throw Error('本机任务进行中');
      busy = true;
      try {
        if (config.major === 4 && req.op === 'motionBetween4') {
          const input = path.join(work, uid() + '.keys.json'),
            dest = path.join(work, uid() + '.body.json');
          const raw = JSON.stringify(req.recipe);
          if (!raw || Buffer.byteLength(raw) > 65536) throw Error('姿势参数无效');
          fs.writeFileSync(input, raw, { flag: 'wx' });
          await invoke([tool, 'studio4', 'inbetween', input, '--out', dest]);
          if (fs.statSync(dest).size > 8000000) throw Error('轨迹文件超出容量');
          return JSON.parse(fs.readFileSync(dest, 'utf8'));
        }
        if (config.major === 4 && req.op === 'buildActor') {
          const id = uid(),
            input = path.join(work, id + '.json'),
            dest = path.join(work, id + '.actor.json');
          const raw = JSON.stringify(req.recipe);
          if (!raw || Buffer.byteLength(raw) > 4096) throw Error('角色参数无效');
          fs.writeFileSync(input, raw, { flag: 'wx' });
          await invoke(['-m', 'dynamics.studio4.atelier', input, cache, dest]);
          return JSON.parse(fs.readFileSync(dest, 'utf8'));
        }
        if (config.major === 4 && req.op === 'startMotion4') {
          if (!Number.isInteger(req.size) || req.size < 20 || req.size > 268435456)
            throw Error('请选择 256 MiB 以内的动作文件');
          const ext = /\.(bvh(?:\.gz)?|glb)$/i.exec(String(req.name))?.[0]?.toLowerCase();
          if (!ext) throw Error('需要 BVH、BVH.GZ 或带动画的 GLB');
          upload = { motion: true, size: req.size, file: path.join(work, uid() + ext), done: 0 };
          return true;
        }
        if (req.op === 'start') {
          const ext = path.extname(req.name).toLowerCase();
          const stem = safe(path.basename(req.name, path.extname(req.name)));
          const file = (/^(CON|AUX|PRN|NUL|COM[0-9]|LPT[0-9])$/i.test(stem) ? '_' : '') + stem + ext;
          if (
            !/\.(glb|bin)$/i.test(file) ||
            !Number.isInteger(req.size) ||
            req.size < 20 ||
            req.size > 268435456
          )
            throw Error('选择 256 MiB 以内的 GLB 或 BIN');
          const dir = path.join(work, uid());
          fs.mkdirSync(dir);
          upload = { size: req.size, file: path.join(dir, file), done: 0 };
          return true;
        }
        if (req.op === 'chunk') {
          if (typeof req.chunk !== 'string' || req.chunk.length > 4200000) throw Error('角色数据分块无效');
          const part = Buffer.from(req.chunk, 'base64');
          if (!upload || upload.done + part.length > upload.size) throw Error('角色文件长度超出预期');
          fs.appendFileSync(upload.file, part);
          upload.done += part.length;
          return true;
        }
        if (req.op === 'finish') {
          if (!upload || upload.done !== upload.size) throw Error('本机读取文件不完整');
          if (config.major === 4 && upload.motion) {
            const motion = upload,
              dest = path.join(work, uid() + '.body.json');
            upload = null;
            await invoke([tool, 'studio4', 'import-motion', motion.file, '--out', dest]);
            return JSON.parse(fs.readFileSync(dest, 'utf8'));
          }
          const file = upload.file,
            json = path.join(work, uid() + '.json');
          upload = null;
          await invoke(['-m', 'dynamics.studio3.desktop', file, cache, json]);
          return JSON.parse(fs.readFileSync(json, 'utf8'));
        }
        if (req.op === 'rgbz') {
          if (!proof?.hdr || req.token !== proof.token) throw Error('请先勾选保存 EXR 并渲染当前帧');
          const off = req.offset;
          const size = fs.statSync(proof.hdr).size;
          if (!Number.isSafeInteger(off) || off < 0 || off >= size || size > 160 * 1024 * 1024)
            throw Error('EXR 分块范围无效');
          const buf = Buffer.allocUnsafe(Math.min(size - off, 3 * 1024 * 1024));
          const fd = fs.openSync(proof.hdr, 'r');
          try {
            if (fs.readSync(fd, buf, 0, buf.length, off) !== buf.length) throw Error('EXR 暂时无法完整读取');
          } finally {
            fs.closeSync(fd);
          }
          return { length: size, data: buf.toString('base64') };
        }
        if (req.op === 'proof') {
          // Only the packet just written by this host can be used. No path,
          // shader name or additional command line is accepted from the page.
          if (!proof || req.token !== proof.token) throw Error('请重新渲染当前帧');
          if (!proof.ready) {
            const ray = path.resolve(engine, '../DXR/bin/StudioRay.exe');
            await invoke([proof.packet, proof.png, '--standard', '--no-exr'], null, null, ray);
            proof.ready = true;
          }
          if (fs.statSync(proof.png).size > 40 * 1024 * 1024) throw Error('请在本机查看原图');
          return fs.readFileSync(proof.png).toString('base64');
        }
        if (req.op === 'load') return await readModel(req.id);
        if (req.op === 'render') {
          jobRunning = true;
          return await render(req.input);
        }
        throw Error('不支持这个任务');
      } finally {
        busy = false;
        cancelled = null;
        jobRunning = false;
      }
    }
    await page.exposeFunction('__mwNative', (req) => {
      const task = bridge(req).then(
        (value) => ({ value }),
        (err) => ({ error: err.message })
      );
      if (req.op !== 'stop' && req.op !== 'remember') workDone = task;
      return task;
    });
    await page.goto(here, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.studio3?.state.ready || window.previewFailure);
    const failure = await page.evaluate(() => window.previewFailure);
    if (failure) throw Error(failure);
    if (config.check) {
      if (config.casting && config.major === 4)
        await require('../studio4/desktop_cast.cjs').verify(page, config);
      else if (config.motion && config.major === 4)
        await require('../studio4/desktop_motion.cjs').verify(page, config);
      else await require('./desktop_checks.cjs').verify(page, config);
      return;
    }
    await new Promise((resolve) => {
      page.once('close', resolve);
      browser.once('disconnected', resolve);
    });
  } finally {
    if (jobRunning) stop();
    if (workDone) await workDone;
    if (browser.connected) await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
