import type { LucideIcon } from 'lucide-react';

export interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  /** Match only the exact path (for section index routes). */
  end?: boolean;
}

export interface NavSection {
  title?: string;
  items: NavItem[];
}
