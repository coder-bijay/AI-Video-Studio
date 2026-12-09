export interface NavItem {
  href: string;
  label: string;
  /** Phase that delivers the module; shown on placeholder pages until then. */
  phase: number;
}

/** Frontend modules from PRD §9. Per-content-item studios live under a project. */
export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', phase: 1 },
  { href: '/projects', label: 'Projects', phase: 2 },
  { href: '/media', label: 'Media Library', phase: 8 },
  { href: '/publishing', label: 'Publishing', phase: 12 },
  { href: '/rules', label: 'Content Rules', phase: 3 },
  { href: '/audiences', label: 'Audience Profiles', phase: 3 },
  { href: '/integrations', label: 'Integrations', phase: 11 },
  { href: '/operations', label: 'Operations', phase: 13 },
  { href: '/settings', label: 'Settings', phase: 3 },
];
