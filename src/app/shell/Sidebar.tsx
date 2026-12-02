import { useState } from 'react';
import { NavLink } from 'react-router';
import {
  BarChart3,
  Bot,
  BrainCircuit,
  Briefcase,
  ClipboardCheck,
  CalendarDays,
  Inbox as InboxIcon,
  LayoutDashboard,
  Menu,
  Megaphone,
  Mic2,
  PanelLeftClose,
  PanelLeftOpen,
  PhoneCall,
  ScanSearch,
  Settings as SettingsIcon,
  Sparkles,
  Users,
  X,
} from 'lucide-react';

export const SHELL_NAV_ITEMS: Array<{ to: string; label: string; icon: typeof LayoutDashboard }> = [
  { to: '/', label: 'Command Center', icon: LayoutDashboard },
  { to: '/leads', label: 'Leads', icon: Users },
  { to: '/prospecting', label: 'Prospecting', icon: ScanSearch },
  { to: '/deal', label: 'Deal', icon: Briefcase },
  { to: '/property-log', label: 'Property log', icon: ClipboardCheck },
  { to: '/inbox', label: 'Inbox', icon: InboxIcon },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/fleet', label: 'AI agents', icon: Bot },
  { to: '/memory', label: 'Team knowledge', icon: BrainCircuit },
  { to: '/skills', label: 'Playbooks', icon: Sparkles },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/campaigns', label: 'Campaigns', icon: Megaphone },
  { to: '/dialer', label: 'Dialer', icon: PhoneCall },
  { to: '/ava-chat', label: 'Ava Chat', icon: Mic2 },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
];

function isHostedShell() {
  if (typeof window === 'undefined') return false;
  const host = String(window.location.hostname || '').toLowerCase();
  return host.includes('pbkcommandcenter') || host.endsWith('.netlify.app');
}

function buildReleaseLabel(collapsed: boolean) {
  const commit = String(
    import.meta.env.VITE_COMMIT_SHA || import.meta.env.VITE_GIT_SHA || ''
  ).slice(0, 7);
  const release = String(
    import.meta.env.VITE_PBK_RELEASE ||
      import.meta.env.VITE_APP_VERSION ||
      import.meta.env.VITE_RELEASE_ID ||
      commit ||
      (isHostedShell() ? 'production' : 'dev')
  );
  const buildDate = String(
    import.meta.env.VITE_BUILD_DATE || import.meta.env.VITE_BUILD_TIME || ''
  ).trim();
  if (collapsed) return release;
  return [release, buildDate || (isHostedShell() ? 'hosted build' : 'local build')]
    .filter(Boolean)
    .join(' shell - ');
}

interface SidebarProps {
  collapsed: boolean;
  pendingApprovals?: number;
  prefsSource?: string;
  onToggleRail: () => void;
}

export function Sidebar({
  collapsed,
  pendingApprovals = 0,
  prefsSource = 'This browser',
  onToggleRail,
}: SidebarProps) {
  return (
    <aside data-collapsed={collapsed} className="pbk-shell-sidebar hidden h-full bg-slate-950 border-r border-slate-800 md:flex md:flex-col">
      <div className="pbk-shell-sidebar-head h-14 flex items-center justify-between gap-2 px-4 border-b border-slate-800">
        <div className="pbk-shell-brand min-w-0">
          <span className="pbk-shell-brand-mark">PBK</span>
          {!collapsed && <span className="pbk-shell-brand-word">Paradise</span>}
        </div>
        <button
          type="button"
          onClick={onToggleRail}
          data-source="PATCH /api/settings ui.railCollapsed"
          data-fallback="localStorage:pbk:prefs:v1"
          className="pbk-shell-rail-toggle grid h-8 w-8 place-items-center rounded-lg border border-slate-800 text-slate-500 transition hover:border-sky-500/40 hover:text-sky-200"
          aria-label={collapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
          title={`Collapse/expand rail ([) - ${prefsSource}`}
        >
          {collapsed ? <PanelLeftOpen size={17} aria-hidden="true" /> : <PanelLeftClose size={17} aria-hidden="true" />}
        </button>
      </div>

      <nav className="pbk-shell-nav flex-1 py-3" aria-label="Workspace pages">
        {SHELL_NAV_ITEMS.map(({ to, label, icon: Icon }) => {
          const showBadge = to === '/inbox' && pendingApprovals > 0;
          return (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              aria-label={showBadge ? `${label}, ${pendingApprovals} pending approvals` : label}
              className={({ isActive }) =>
                [
                  'pbk-shell-nav-link flex items-center gap-3 px-4 py-2.5 text-sm transition-colors',
                  collapsed ? 'justify-center' : '',
                  isActive
                    ? 'active bg-slate-800 text-white border-l-2 border-emerald-500'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900 border-l-2 border-transparent',
                ].join(' ')
              }
              title={collapsed ? label : undefined}
            >
              <span className="relative grid place-items-center">
                <Icon size={16} aria-hidden="true" />
                {showBadge && collapsed && (
                  <span className="absolute -right-2 -top-2 min-w-4 rounded-full bg-amber-300 px-1 text-center text-[10px] font-bold leading-4 text-slate-950">
                    {pendingApprovals > 9 ? '9+' : pendingApprovals}
                  </span>
                )}
              </span>
              {!collapsed && (
                <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                  <span>{label}</span>
                  {showBadge && (
                    <span className="min-w-5 rounded-full bg-amber-300 px-1.5 text-center text-[10px] font-bold leading-5 text-slate-950">
                      {pendingApprovals > 99 ? '99+' : pendingApprovals}
                    </span>
                  )}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div
        className="pbk-shell-release p-3 text-[11px] text-slate-500 border-t border-slate-800"
        data-source="build env"
      >
        {collapsed ? (
          <span title={`Source details: ${buildReleaseLabel(true)}`}>PBK</span>
        ) : (
          <details className="pbk-tech-details">
            <summary>Source details</summary>
            <span>{buildReleaseLabel(false)}</span>
          </details>
        )}
      </div>
    </aside>
  );
}

export function MobileShellNavigation({ pendingApprovals = 0 }: { pendingApprovals?: number }) {
  const [open, setOpen] = useState(false);
  const primaryItems: typeof SHELL_NAV_ITEMS = [
    { to: '/ava-chat', label: 'Ava', icon: Mic2 },
    { to: '/leads', label: 'Leads', icon: Users },
    { to: '/inbox', label: 'Inbox', icon: InboxIcon },
    { to: '/', label: 'Tasks', icon: ClipboardCheck },
  ];
  const primaryPaths = new Set(primaryItems.map((item) => item.to));
  const overflowItems = SHELL_NAV_ITEMS.filter((item) => !primaryPaths.has(item.to));

  return (
    <>
      <nav className="pbk-mobile-shell-nav md:hidden" aria-label="Mobile shell navigation">
        {primaryItems.map(({ to, label, icon: Icon }) => {
          const showBadge = (to === '/inbox' || to === '/') && pendingApprovals > 0;
          const visibleLabel = label;
          const visibleBadge = pendingApprovals > 9 ? '9+' : pendingApprovals;
          return (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `pbk-mobile-shell-nav-item ${isActive ? 'active' : ''}`.trim()
              }
              aria-label={showBadge ? `${visibleBadge} ${visibleLabel}` : visibleLabel}
            >
              <span className="pbk-mobile-shell-nav-icon">
                <Icon size={17} />
                {showBadge && <span className="pbk-mobile-shell-nav-badge">{visibleBadge}</span>}
              </span>
              <span>{visibleLabel}</span>
            </NavLink>
          );
        })}
        <button
          type="button"
          className="pbk-mobile-shell-nav-item"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          aria-controls="pbk-mobile-shell-menu"
          aria-label="More - open all dashboard pages"
        >
          <span className="pbk-mobile-shell-nav-icon">
            <Menu size={18} />
          </span>
          <span>More</span>
        </button>
      </nav>

      {open && (
        <div
          className="pbk-mobile-shell-menu-backdrop md:hidden"
          role="presentation"
          onMouseDown={() => setOpen(false)}
        >
          <section
            id="pbk-mobile-shell-menu"
            className="pbk-mobile-shell-menu"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pbk-mobile-shell-menu-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="pbk-mobile-shell-menu-head">
              <div>
                <div className="pbk-mobile-shell-menu-kicker">PBK navigation</div>
                <h2 id="pbk-mobile-shell-menu-title">All dashboard pages</h2>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close navigation">
                <X size={18} />
              </button>
            </div>
            <div className="pbk-mobile-shell-menu-grid">
              {overflowItems.map(({ to, label, icon: Icon }) => {
                const showBadge = to === '/inbox' && pendingApprovals > 0;
                return (
                  <NavLink
                    key={to}
                    to={to}
                    className={({ isActive }) =>
                      `pbk-mobile-shell-menu-link ${isActive ? 'active' : ''}`.trim()
                    }
                    onClick={() => setOpen(false)}
                  >
                    <Icon size={17} />
                    <span>{label}</span>
                    {showBadge && (
                      <strong>{pendingApprovals > 99 ? '99+' : pendingApprovals}</strong>
                    )}
                  </NavLink>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
