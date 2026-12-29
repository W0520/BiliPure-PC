import React from "react";
import {
  Bookmark,
  Clock,
  Compass,
  Flame,
  Folder,
  Heart,
  Play,
  Search,
  Sparkles,
  Star,
  Tv,
  User,
  Zap,
} from "lucide-react";
import type { CustomShortcutIconId } from "../types/bilibili";

const ICON_COMPONENTS: Record<CustomShortcutIconId, React.FC<{ className?: string }>> = {
  star: Star,
  heart: Heart,
  bookmark: Bookmark,
  compass: Compass,
  flame: Flame,
  tv: Tv,
  clock: Clock,
  user: User,
  search: Search,
  play: Play,
  sparkles: Sparkles,
  zap: Zap,
  folder: Folder,
};

export const CustomShortcutIcon: React.FC<{
  icon: CustomShortcutIconId;
  className?: string;
}> = ({ icon, className = "w-4 h-4" }) => {
  const Comp = ICON_COMPONENTS[icon] || Star;
  return <Comp className={className} />;
};
