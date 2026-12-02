// Runs behind the existing bridge authentication. Never trusts client-supplied roles/workspaces.
export async function handleChannelSetupHttp({
  method,
  path,
  body = {},
  principal,
  service,
  storageAvailable = false,
}) {
  if (!principal || principal.workspaceId !== 'pbk')
    return { status: 403, body: { ok: false, error: 'workspace_not_allowed' } };
  try {
    if (path === '/api/channel-setup/status' && method === 'GET')
      return {
        status: 200,
        body: {
          ok: true,
          ...service.status(),
          storageAvailable,
          canRequestApproval: principal.role === 'admin',
        },
      };
    if (path === '/api/channel-setup/inspect' && method === 'GET')
      return { status: 200, body: { ok: true, evidence: await service.inspect(principal) } };
    if (!storageAvailable)
      return {
        status: 503,
        body: {
          ok: false,
          error: 'setup_storage_unavailable',
          message:
            'The reviewed setup migration has not been applied. Read-only inspection is available; saved jobs and execution remain blocked.',
        },
      };
    if (path === '/api/channel-setup/jobs' && method === 'GET')
      return { status: 200, body: { ok: true, jobs: await service.list(principal) } };
    if (path === '/api/channel-setup/jobs' && method === 'POST')
      return { status: 201, body: { ok: true, job: await service.create(principal, body) } };
    const match = path.match(
      /^\/api\/channel-setup\/jobs\/([a-f0-9-]{36})\/(quote|approval|resume|verify|reconcile|cancel)$/
    );
    if (match && method === 'POST') {
      if (!Number.isSafeInteger(body.version) || body.version < 1) throw Error('invalid_version');
      const run = {
        quote: () => service.quote(principal, match[1], body.version),
        approval: () =>
          service.requestApproval(principal, match[1], body.version, {
            ceilingMinor: body.ceilingMinor,
          }),
        resume: () => service.resume(principal, match[1], body.version),
        verify: () => service.verify(principal, match[1], body.version),
        reconcile: () => service.reconcile(principal, match[1], body.version),
        cancel: () => service.cancel(principal, match[1], body.version),
      };
      return { status: 200, body: { ok: true, job: await run[match[2]]() } };
    }
    return { status: 404, body: { ok: false, error: 'setup_route_not_found' } };
  } catch (e) {
    const safe =
      /^(invalid_|not_|approval_|quote_|budget_|admin_|workspace_|actor_|job_|version_|provider_|durable_)[a-z_]+$/.test(
        e.message || ''
      )
        ? e.message
        : 'setup_temporarily_unavailable';
    return {
      status:
        safe === 'admin_required' ? 403 : safe === 'setup_temporarily_unavailable' ? 503 : 409,
      body: { ok: false, error: safe },
    };
  }
}
