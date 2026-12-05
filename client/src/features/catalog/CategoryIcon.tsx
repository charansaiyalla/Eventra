import type { CategoryIcon as CategoryIconName } from '@eventra/shared';
import {
  Baby,
  BookOpen,
  Briefcase,
  Camera,
  Drama,
  Dumbbell,
  Film,
  Gamepad2,
  GraduationCap,
  HeartPulse,
  Landmark,
  Laptop,
  Mic,
  Music,
  Palette,
  PartyPopper,
  Shapes,
  Sparkles,
  Tent,
  Trophy,
  Utensils,
  type LucideIcon,
} from 'lucide-react';

/** Explicit map: only icons in CATEGORY_ICONS are bundled. */
export const CATEGORY_ICON_COMPONENTS: Record<CategoryIconName, LucideIcon> = {
  music: Music,
  mic: Mic,
  drama: Drama,
  trophy: Trophy,
  palette: Palette,
  utensils: Utensils,
  laptop: Laptop,
  briefcase: Briefcase,
  'graduation-cap': GraduationCap,
  'heart-pulse': HeartPulse,
  'party-popper': PartyPopper,
  film: Film,
  baby: Baby,
  landmark: Landmark,
  sparkles: Sparkles,
  tent: Tent,
  gamepad: Gamepad2,
  'book-open': BookOpen,
  camera: Camera,
  dumbbell: Dumbbell,
};

export function CategoryIcon({
  icon,
  className,
}: {
  icon: CategoryIconName | null;
  className?: string;
}) {
  const Icon = icon ? CATEGORY_ICON_COMPONENTS[icon] : Shapes;
  return <Icon className={className} aria-hidden />;
}
