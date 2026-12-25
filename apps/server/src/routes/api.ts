import {
  accountCreateSchema,
  accountPatchSchema,
  analyticsQuerySchema,
  resultsQuerySchema,
  bulkInputSchema,
  ideaInputSchema,
  ideaPatchSchema,
  uploadMarkSchema,
  videoImportSchema,
  markPostedSchema,
  mediaQuerySchema,
  oauthCompleteSchema,
  PLATFORMS,
  postInputSchema,
  profilePatchSchema,
  pushDeviceSchema,
  pushRemoveSchema,
  reorderSchema,
  rescheduleSchema,
  settingsPatchSchema,
  targetQuerySchema,
  templateInputSchema,
  uploadInitSchema,
  uploadPartsSchema,
  uuid,
} from '@scc/shared';
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { App } from '../context.ts';
import { requireStorage } from '../context.ts';
import { scheduleSync } from '../jobs/queue.ts';
import { conflict, notFound } from '../lib/errors.ts';
import * as accounts from '../services/accounts.ts';
import { getCoach } from '../services/coach.ts';
import { exportWorkbook } from '../services/export.ts';
import * as ideas from '../services/ideas.ts';
import * as insights from '../services/insights.ts';
import * as media from '../services/media.ts';
import * as posts from '../services/posts.ts';
import * as push from '../services/push.ts';
import * as targets from '../services/targets.ts';
import * as users from '../services/users.ts';
import { parse, userId } from './http.ts';

const id = (req: Request) => parse(uuid, req.params.id);

export function apiRoutes(app: App): Router {
  const { sql } = app;
  const r = Router();

  // ── Me, settings, system ──
  r.get('/me', async (req, res) => void res.json(await users.getMe(app, req.user!)));
  r.patch('/me', async (req, res) => void res.json(await users.updateProfile(app, req.user!, parse(profilePatchSchema, req.body).displayName)));
  r.patch('/settings', async (req, res) => void res.json(await users.updateSettings(app, userId(req), parse(settingsPatchSchema, req.body))));
  r.get('/system', async (_req, res) => void res.json(await insights.getSystemStatus(app)));
  r.get('/overview', async (req, res) => void res.json(await insights.getOverview(app, userId(req))));
  r.get('/analytics', async (req, res) => void res.json(await insights.getAnalytics(app, userId(req), parse(analyticsQuerySchema, req.query))));
  r.get('/results', async (req, res) => void res.json(await insights.getResults(app, userId(req), parse(resultsQuerySchema, req.query).days)));
  r.get('/coach', async (req, res) => void res.json(await getCoach(app, userId(req))));
  r.get('/export', async (req, res) => {
    const { file, name } = await exportWorkbook(app, userId(req));
    res.attachment(name).type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(file);
  });

  // ── Accounts ──
  r.get('/accounts', async (req, res) => void res.json(await accounts.listAccounts(sql, userId(req), app.now())));
  r.post('/accounts', async (req, res) => {
    const { platform, label } = parse(accountCreateSchema, req.body);
    await accounts.addAccountSlot(sql, userId(req), platform, label);
    res.status(201).json(await accounts.listAccounts(sql, userId(req), app.now()));
  });
  r.patch('/accounts/:id', async (req, res) => {
    await accounts.renameAccount(sql, userId(req), id(req), parse(accountPatchSchema, req.body).label);
    res.json({ ok: true });
  });
  r.delete('/accounts/:id', async (req, res) => {
    await accounts.removeAccountSlot(app, userId(req), id(req));
    res.json({ ok: true });
  });
  r.post('/accounts/:id/connect', async (req, res) => void res.json(await accounts.startConnect(app, userId(req), id(req))));
  r.post('/accounts/:id/disconnect', async (req, res) => void res.json(await accounts.disconnect(app, userId(req), id(req))));
  r.post('/accounts/:id/check', async (req, res) => void res.json({ status: await accounts.checkAccount(app, userId(req), id(req)) }));
  r.post('/accounts/:id/sync', async (req, res) => {
    const account = await accounts.getAccount(sql, userId(req), id(req));
    if (account.status === 'disconnected') throw conflict('not_connected', 'Connect this account first.');
    await scheduleSync(sql, account.userId, account.id, app.now());
    res.status(202).json({ ok: true });
  });
  r.post('/oauth/:platform/complete', async (req, res) => {
    const platform = parse(z.enum(PLATFORMS), req.params.platform);
    res.json(await accounts.completeConnect(app, userId(req), platform, parse(oauthCompleteSchema, req.body)));
  });

  // ── Media ──
  r.get('/media', async (req, res) => void res.json(await media.listMedia(app, userId(req), parse(mediaQuerySchema, req.query))));
  r.get('/media/:id', async (req, res) => void res.json(await media.getMedia(app, userId(req), id(req))));
  r.get('/media/:id/download', async (req, res) => {
    const file = (await media.findMedia(sql, userId(req), [id(req)])).get(id(req));
    if (!file || file.status !== 'ready') throw notFound('File');
    res.json({ url: await requireStorage(app).presignGet(file.storageKey, 3600, file.fileName) });
  });
  r.post('/media/uploads', async (req, res) => void res.status(201).json(await media.startUpload(app, userId(req), parse(uploadInitSchema, req.body))));
  r.get('/media/:id/parts', async (req, res) => void res.json(await media.uploadStatus(app, userId(req), id(req))));
  r.post('/media/:id/parts', async (req, res) => void res.json(await media.signParts(app, userId(req), id(req), parse(uploadPartsSchema, req.body).partNumbers)));
  r.post('/media/:id/complete', async (req, res) => void res.json(await media.finishUpload(app, userId(req), id(req))));
  r.delete('/media/:id', async (req, res) => {
    await media.deleteMedia(app, userId(req), id(req), req.query.force === 'true');
    res.json({ ok: true });
  });

  // ── Posts (everything written once, for all accounts) ──
  r.post('/posts', async (req, res) => void res.status(201).json(await posts.createPost(app, userId(req), parse(postInputSchema, req.body))));
  r.post('/posts/bulk', async (req, res) => void res.status(201).json(await posts.bulkSchedule(app, userId(req), parse(bulkInputSchema, req.body))));
  r.get('/posts/drafts', async (req, res) => void res.json(await posts.listDrafts(app, userId(req))));
  r.get('/posts/:id', async (req, res) => void res.json(await posts.getPost(app, userId(req), id(req))));
  r.put('/posts/:id', async (req, res) => void res.json(await posts.updatePost(app, userId(req), id(req), parse(postInputSchema, req.body))));
  r.delete('/posts/:id', async (req, res) => void res.json(await posts.deletePost(app, userId(req), id(req))));
  r.post('/posts/:id/duplicate', async (req, res) => void res.status(201).json(await posts.duplicatePost(app, userId(req), id(req))));

  // ── Targets (one account's copy of a post, with its own time and status) ──
  r.get('/targets', async (req, res) => void res.json(await targets.listTargets(app, userId(req), parse(targetQuerySchema, req.query))));
  r.post('/targets/reorder', async (req, res) => {
    const { accountId, orderedIds } = parse(reorderSchema, req.body);
    await posts.reorderQueue(app, userId(req), accountId, orderedIds);
    res.json({ ok: true });
  });
  r.get('/targets/:id', async (req, res) => void res.json(await targets.getTarget(app, userId(req), id(req))));
  r.get('/targets/:id/results', async (req, res) => void res.json(await insights.getPostResults(app, userId(req), id(req))));
  r.get('/targets/:id/logs', async (req, res) => void res.json(await targets.targetLogs(app, userId(req), id(req))));
  r.delete('/targets/:id', async (req, res) => void res.json(await posts.deleteTarget(app, userId(req), id(req))));
  r.post('/targets/:id/reschedule', async (req, res) => {
    await posts.rescheduleTarget(app, userId(req), id(req), new Date(parse(rescheduleSchema, req.body).scheduledAt));
    res.json(await targets.getTarget(app, userId(req), id(req)));
  });
  r.post('/targets/:id/cancel', async (req, res) => void res.json(await posts.cancelTarget(app, userId(req), id(req))));
  r.post('/targets/:id/retry', async (req, res) => {
    await posts.retryTarget(app, userId(req), id(req));
    res.json(await targets.getTarget(app, userId(req), id(req)));
  });
  r.post('/targets/:id/publish-now', async (req, res) => {
    await posts.publishTargetNow(app, userId(req), id(req));
    res.json(await targets.getTarget(app, userId(req), id(req)));
  });
  r.post('/targets/:id/mark-posted', async (req, res) => {
    await posts.markPosted(app, userId(req), id(req), parse(markPostedSchema, req.body ?? {}));
    res.json(await targets.getTarget(app, userId(req), id(req)));
  });

  r.post('/targets/:id/reopen', async (req, res) => {
    await posts.reopenPlan(app, userId(req), id(req));
    res.json(await targets.getTarget(app, userId(req), id(req)));
  });

  // ── Reusable text ──
  r.get('/captions/recent', async (req, res) => void res.json(await insights.recentCaptions(app, userId(req))));
  r.get('/templates', async (req, res) => {
    res.json(await sql`select id, name, kind, platform, title, caption, tags, created_at from scc.post_templates where user_id = ${userId(req)} order by created_at desc`);
  });
  r.post('/templates', async (req, res) => {
    const t = parse(templateInputSchema, req.body);
    const [row] = await sql`
      insert into scc.post_templates (user_id, name, kind, platform, title, caption, tags)
      values (${userId(req)}, ${t.name}, ${t.kind}, ${t.platform}, ${t.title}, ${t.caption}, ${t.tags}::text[])
      returning id, name, kind, platform, title, caption, tags, created_at`;
    res.status(201).json(row);
  });
  r.delete('/templates/:id', async (req, res) => {
    const rows = await sql`delete from scc.post_templates where id = ${id(req)} and user_id = ${userId(req)} returning id`;
    if (!rows.length) throw notFound('Template');
    res.json({ ok: true });
  });

  // ── Ideas ──
  r.get('/ideas', async (req, res) => void res.json(await ideas.listIdeas(sql, userId(req))));
  r.post('/ideas', async (req, res) => void res.status(201).json(await ideas.addIdea(sql, userId(req), parse(ideaInputSchema, req.body))));
  r.post('/ideas/import', async (req, res) => void res.json(await ideas.importVideos(sql, userId(req), parse(videoImportSchema, req.body).videos)));
  r.post('/ideas/uploads', async (req, res) => void res.json(await ideas.markUploads(sql, userId(req), parse(uploadMarkSchema, req.body))));
  r.patch('/ideas/:id', async (req, res) => void res.json(await ideas.changeIdea(sql, userId(req), id(req), parse(ideaPatchSchema, req.body))));
  r.delete('/ideas/:id', async (req, res) => {
    await ideas.deleteIdea(sql, userId(req), id(req));
    res.json({ ok: true });
  });

  // ── Notifications ──
  r.get('/push', async (_req, res) => void res.json({ publicKey: (await push.pushKeys(app)).publicKey }));
  r.post('/push/devices', async (req, res) => void res.status(201).json({ sent: await push.addDevice(app, userId(req), parse(pushDeviceSchema, req.body)) }));
  r.delete('/push/devices', async (req, res) => {
    await push.removeDevice(sql, userId(req), parse(pushRemoveSchema, req.body).endpoint);
    res.json({ ok: true });
  });
  r.get('/notifications', async (req, res) => void res.json(await insights.listNotifications(app, userId(req))));
  r.post('/notifications/read', async (req, res) => {
    const { ids } = parse(z.object({ ids: z.array(uuid).max(100).optional() }), req.body ?? {});
    await sql`update scc.notifications set read_at = now() where user_id = ${userId(req)} and read_at is null ${ids ? sql`and id = any(${ids}::uuid[])` : sql``}`;
    res.json({ ok: true });
  });

  return r;
}
