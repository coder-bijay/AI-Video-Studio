import type { IconName } from '../ui/icons';

export interface NavItem {
  href: string;
  label: string;
  /** Phase that delivers the module; shown on placeholder pages until then. */
  phase: number;
  icon: IconName;
}

/** Frontend modules from PRD §9. Per-content-item studios live under a project. */
export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', phase: 1, icon: 'dashboard' },
  { href: '/projects', label: 'Projects', phase: 2, icon: 'folder' },
  { href: '/media', label: 'Media Library', phase: 8, icon: 'image' },
  { href: '/publishing', label: 'Publishing', phase: 12, icon: 'send' },
  { href: '/rules', label: 'Content Rules', phase: 3, icon: 'shield' },
  { href: '/audiences', label: 'Audience Profiles', phase: 3, icon: 'users' },
  { href: '/integrations', label: 'Integrations', phase: 11, icon: 'plug' },
  { href: '/operations', label: 'Operations', phase: 13, icon: 'pulse' },
  { href: '/settings', label: 'Settings', phase: 3, icon: 'settings' },
];
