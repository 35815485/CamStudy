import { Hono } from 'hono';
import type { Env } from '../env';
import type { AppPorts } from '../ports';
import { fail, ok, parseQuery } from '../lib/http';
import { getSessionUser, requireRole } from '../lib/auth';

const tutorRoutes = new Hono<{ Bindings: Env; Variables: { ports: AppPorts } }>();

// =============== Tutor 面板（tutor / admin 可见） ===============

/** GET /tutor/students
 *  tutor → 自己名下学生；admin → 所有学生（可选 tutor_id 过滤）
 *  权限：tutor / admin 均可访问
 */
tutorRoutes.get('/tutor/students', async (c) => {
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const user = await requireRole(c, ['tutor', 'admin']);

  const raw = c.req.query();
  const parsedLimit = Number(raw.limit ?? '');
  const limit = Number.isFinite(parsedLimit) ? Math.max(1, Math.min(Math.trunc(parsedLimit), 200)) : 50;
  const tutorId = user.role === 'admin' && typeof raw.tutor_id === 'string' ? raw.tutor_id : user.id;

  const items = await ctx.tutorPanel.listStudents(tutorId, { limit });
  return ok({ items, tutor_id: tutorId });
});

/** GET /tutor/students/:id
 *  tutor 只能看自己名下的学生；admin 可看任意学生
 */
tutorRoutes.get('/tutor/students/:id', async (c) => {
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const user = await requireRole(c, ['tutor', 'admin']);
  const studentId = c.req.param('id');

  if (user.role !== 'admin') {
    const mine = await ctx.userLinks.listStudentsForTutor(user.id);
    if (!mine.some((s) => s.student_id === studentId)) {
      return fail('FORBIDDEN', '该学生不在你名下');
    }
  }

  const detail = await ctx.tutorPanel.getStudentDetail(studentId);
  if (!detail) return fail('NOT_FOUND', '学生不存在');
  return ok(detail);
});

/** GET /tutor/students/:id/attempts — 某学生最近 attempts
 *  tutor 权限校验同上
 */
tutorRoutes.get('/tutor/students/:id/attempts', async (c) => {
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const user = await requireRole(c, ['tutor', 'admin']);
  const studentId = c.req.param('id');

  if (user.role !== 'admin') {
    const mine = await ctx.userLinks.listStudentsForTutor(user.id);
    if (!mine.some((s) => s.student_id === studentId)) {
      return fail('FORBIDDEN', '该学生不在你名下');
    }
  }

  const detail = await ctx.tutorPanel.getStudentDetail(studentId);
  if (!detail) return fail('NOT_FOUND', '学生不存在');
  return ok({ attempts: detail.recentAttempts });
});

/** GET /tutor/students/:id/errors — 某学生 top errors
 *  复用 getStudentDetail 返回数据（limit 10）
 */
tutorRoutes.get('/tutor/students/:id/errors', async (c) => {
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const user = await requireRole(c, ['tutor', 'admin']);
  const studentId = c.req.param('id');

  if (user.role !== 'admin') {
    const mine = await ctx.userLinks.listStudentsForTutor(user.id);
    if (!mine.some((s) => s.student_id === studentId)) {
      return fail('FORBIDDEN', '该学生不在你名下');
    }
  }

  const detail = await ctx.tutorPanel.getStudentDetail(studentId);
  if (!detail) return fail('NOT_FOUND', '学生不存在');
  return ok({ errors: detail.topErrors });
});

// =============== Admin 管理 user_links ===============

/** GET /admin/user-links — 列出全部绑定关系（可按 tutor_id / student_id 过滤） */
tutorRoutes.get('/admin/user-links', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const raw = c.req.query();
  if (typeof raw.tutor_id === 'string') {
    const items = await ctx.userLinks.listStudentsForTutor(raw.tutor_id);
    return ok({ items, filter: 'tutor_id' });
  }
  if (typeof raw.student_id === 'string') {
    const items = await ctx.userLinks.listTutorsForStudent(raw.student_id);
    return ok({ items, filter: 'student_id' });
  }
  return fail('BAD_REQUEST', '请提供 tutor_id 或 student_id 过滤');
});

/** POST /admin/user-links — 绑定 tutor ↔ student */
tutorRoutes.post('/admin/user-links', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const body = await c.req.json<{ tutor_id: string; student_id: string }>();
  if (!body.tutor_id || !body.student_id) {
    return fail('BAD_REQUEST', 'tutor_id 和 student_id 必填');
  }
  await ctx.userLinks.bind(body.tutor_id, body.student_id);
  return ok({ bound: true, tutor_id: body.tutor_id, student_id: body.student_id });
});

/** DELETE /admin/user-links — 解除绑定 */
tutorRoutes.delete('/admin/user-links', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const ctx = ports.repositories;
  const raw = c.req.query();
  const tutor_id = typeof raw.tutor_id === 'string' ? raw.tutor_id : '';
  const student_id = typeof raw.student_id === 'string' ? raw.student_id : '';
  if (!tutor_id || !student_id) {
    return fail('BAD_REQUEST', 'tutor_id 和 student_id 必填');
  }
  await ctx.userLinks.unbind(tutor_id, student_id);
  return ok({ unbound: true });
});

export { tutorRoutes };
