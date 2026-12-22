/**
 * Buffy Easy Button routes: /easy, /api/easy/status, /api/easy/ship.
 *
 * Loopback owner only. HM_EASY_DISABLED=1 turns the button off. POST /ship needs
 * the X-Easy-Button: ship header and a loopback Origin (plain form posts and
 * other sites are refused).
 */
import fs from 'node:fs';
import { collectEasyStatus, runEasyShip } from './easyButton.mjs';

export function registerEasyRoutes(app, { port, appDir, herImageDir, pageFile, isLocal, fail, clean, disabled = false }) {
  function easyOnly(req, res, next) {
    if (disabled) return fail(res, 403, 'The Easy Button is switched off (HM_EASY_DISABLED=1).', 'EASY_DISABLED');
    if (!isLocal(req)) return fail(res, 403, 'The Easy Button is for the owner on this computer only.', 'EASY_LOCAL_ONLY');
    next();
  }

  app.get('/easy', easyOnly, (req, res) => {
    if (!fs.existsSync(pageFile)) return fail(res, 404, 'The Easy Button page is missing.', 'NOT_FOUND');
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(fs.readFileSync(pageFile, 'utf8'));
  });

  app.get('/api/easy/status', easyOnly, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(await collectEasyStatus({ port, appDir, herImageDir }));
    } catch (error) {
      fail(res, 500, `Could not read the Easy Button status: ${error.message}`, 'EASY_STATUS');
    }
  });

  app.post('/api/easy/ship', easyOnly, async (req, res) => {
    const origin = req.headers.origin;
    if (origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
      return fail(res, 403, 'The Easy Button only accepts requests from its own page.', 'EASY_ORIGIN');
    }
    if (req.headers['x-easy-button'] !== 'ship') {
      return fail(res, 400, 'Missing Easy Button confirmation header.', 'EASY_CONFIRM');
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const runScripts = Array.isArray(body.runScripts)
      ? body.runScripts.filter((entry) => typeof entry === 'string' && entry.trim()).slice(0, 8)
      : [];
    try {
      const result = await runEasyShip({
        port,
        appDir,
        herImageDir,
        message: clean(body.message, 2000),
        runScripts,
        commit: body.commit !== false,
        push: body.push !== false,
        deleteBranches: body.deleteBranches !== false,
        startServer: true,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (error) {
      fail(res, 500, `Easy Button ship failed: ${error.message}`, 'EASY_SHIP');
    }
  });
}
