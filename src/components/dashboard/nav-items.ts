import {
  BarChart3,
  Briefcase,
  Building2,
  CalendarCheck,
  CalendarDays,
  Contact,
  Filter,
  GraduationCap,
  Handshake,
  HeartHandshake,
  Inbox,
  KanbanSquare,
  Library,
  LayoutDashboard,
  Megaphone,
  ListChecks,
  Phone,
  Radar,
  Waypoints,
  Settings,
  ShieldOff,
  Upload,
  Users,
  UsersRound,
  Workflow,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
};

export type NavSection = {
  label?: string;
  items: NavItem[];
};

// Add a page to the portal by adding it here and creating its route.
export const navSections: NavSection[] = [
  {
    items: [
      { label: "Overview", href: "/dashboard", icon: LayoutDashboard },
      { label: "Work (tasks)", href: "/work", icon: KanbanSquare },
      { label: "Content (LinkedIn)", href: "/content", icon: Megaphone },
    ],
  },
  {
    label: "Sales",
    items: [
      { label: "Leads", href: "/dashboard/leads", icon: Radar },
      { label: "Incoming", href: "/dashboard/inbox", icon: Inbox },
      { label: "Contacts", href: "/dashboard/contacts", icon: Contact },
      { label: "Pipeline", href: "/dashboard/pipeline", icon: Filter },
      { label: "Calls", href: "/dashboard/calls", icon: Phone },
      { label: "Call lists", href: "/dashboard/call-lists", icon: ListChecks },
      { label: "Meetings", href: "/dashboard/meetings", icon: CalendarCheck },
      // Sequences and Running routes in one place (30 november 2026): Campaigns and Sequences are tabs of Routes.
      { label: "Routes", href: "/dashboard/routes", icon: Waypoints },
      { label: "Partners", href: "/dashboard/partners", icon: HeartHandshake },
      { label: "Report", href: "/dashboard/report", icon: BarChart3 },
    ],
  },
  {
    label: "Recruitment",
    items: [
      { label: "Clients", href: "/dashboard/clients", icon: Building2 },
      { label: "Vacancies", href: "/dashboard/vacancies", icon: Briefcase },
      { label: "Candidates", href: "/dashboard/candidates", icon: Users },
      { label: "Placements", href: "/dashboard/placements", icon: Handshake },
      { label: "Agenda", href: "/dashboard/agenda", icon: CalendarDays },
    ],
  },
  {
    label: "Academy",
    items: [
      { label: "Courses", href: "/dashboard/academy", icon: GraduationCap },
      { label: "People", href: "/dashboard/academy/people", icon: Contact },
      { label: "Groups", href: "/dashboard/academy/groups", icon: UsersRound },
      { label: "Library", href: "/dashboard/academy/library", icon: Library },
    ],
  },
  {
    label: "Admin",
    items: [
      { label: "Import", href: "/dashboard/import", icon: Upload },
      { label: "Suppressions", href: "/dashboard/suppressions", icon: ShieldOff },
      { label: "Jobs", href: "/dashboard/jobs", icon: Workflow },
      { label: "Settings", href: "/dashboard/settings", icon: Settings },
    ],
  },
];
