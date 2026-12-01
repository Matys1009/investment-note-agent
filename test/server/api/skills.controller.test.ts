import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createTestApp, closeTestApp, TestAppContext } from '../test-utils';
import { SkillLoader } from '../../../server/src/services/skill-loader.service';

describe('SkillsController', () => {
  let ctx: TestAppContext;

  beforeEach(async () => {
    ctx = await createTestApp();
    ctx.app.get(SkillLoader).load();
  });

  afterEach(async () => {
    await closeTestApp(ctx);
  });

  describe('acceptance 20: at least one financial skill available', () => {
    it('returns a non-empty skill list', async () => {
      const res = await request(ctx.app.getHttpServer())
        .get('/api/skills')
        .expect(200);
      expect(Array.isArray(res.body.items)).toBe(true);
      expect(res.body.items.length).toBeGreaterThan(0);
      expect(res.body.items[0]).toHaveProperty('id');
      expect(res.body.items[0]).toHaveProperty('prompt');
    });
  });
});
