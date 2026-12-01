import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createTestApp, closeTestApp, TestAppContext } from '../test-utils';
import { SkillLoader } from '../../../server/src/services/skill-loader.service';
import { SkillService } from '../../../server/src/services/skill.service';

describe('SkillLoader', () => {
  let ctx: TestAppContext;

  beforeEach(async () => {
    ctx = await createTestApp();
  });

  afterEach(async () => {
    await closeTestApp(ctx);
  });

  describe('acceptance 20: standard skill format', () => {
    it('loads at least one financial skill', () => {
      const loader = ctx.app.get(SkillLoader);
      loader.load();
      const service = ctx.app.get(SkillService);
      const skills = service.list();
      expect(skills.length).toBeGreaterThan(0);
      expect(skills[0].prompt).toBeTruthy();
    });
  });
});
