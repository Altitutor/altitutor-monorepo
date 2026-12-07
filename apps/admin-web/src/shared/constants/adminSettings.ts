import {
  Clock,
  Ban,
  FileText,
  CreditCard,
  Calendar,
  CalendarArrowUp,
  Link2,
  Bot,
  Zap,
  Phone,
  Users,
  FileCheck,
  FileStack,
  GraduationCap,
  TrendingUp,
  ClipboardList,
  MessageSquare,
  Printer,
  Layers3,
} from "lucide-react";

export const settingsSections = [
  {
    title: "AI settings",
    items: [
      {
        title: "Agent",
        description: "Set the agent model and system prompt",
        href: "/settings/agent",
        icon: Bot,
      },
      {
        title: "Agent write tools",
        description: "Choose which actions Agent can propose",
        href: "/settings/agent/tools",
        icon: Bot,
      },
      {
        title: "Archived chats",
        description: "Open, restore or delete archived Agent chats",
        href: "/settings/agent/archive",
        icon: Bot,
      },
      {
        title: "Model providers",
        description: "Manage shared AI providers and model profiles",
        href: "/settings/ai-models",
        icon: Layers3,
      },
      {
        title: "MCP connections",
        description: "Connect AI applications and manage their business access",
        href: "/settings/ai-connections",
        icon: Link2,
      },
    ],
  },
  {
    title: "Student records",
    items: [
      {
        title: "End of year rollover",
        description: "Review and assign next year’s student subjects",
        href: "/settings/year-rollover",
        icon: CalendarArrowUp,
      },
      {
        title: "Duplicate students",
        description: "Review possible matches and merge student records",
        href: "/settings/duplicate-students",
        icon: Users,
      },
    ],
  },
  {
    title: "Scheduling",
    items: [
      {
        title: "Venue timezone",
        description: "Set the default timezone for new schedules and portal calendars",
        href: "/settings/scheduling",
        icon: Clock,
      },
      {
        title: "Opening Hours",
        description: "Manage business opening hours by day of the week",
        href: "/settings/opening-hours",
        icon: Clock,
      },
      {
        title: "Blockout Dates",
        description: "Manage staff unavailability dates and times",
        href: "/settings/blockouts",
        icon: Ban,
      },
      {
        title: "Booking Settings",
        description: "Manage global booking configuration settings",
        href: "/settings/booking",
        icon: Calendar,
      },
    ],
  },
  {
    title: "Messaging",
    items: [
      {
        title: "Messaging",
        description:
          "Monitor iMessage connector health and safe recovery operations",
        href: "/settings/messaging",
        icon: MessageSquare,
      },
      {
        title: "Email",
        description: "Shared email templates and your rich text signature",
        href: "/settings/email",
        icon: FileText,
      },
      {
        title: "Message Templates",
        description: "Create and manage message templates",
        href: "/settings/templates",
        icon: FileText,
      },
      {
        title: "Call Routing",
        description: "Configure call routing rules and on-call schedules",
        href: "/settings/call-routing",
        icon: Phone,
      },
      {
        title: "Phone Numbers",
        description:
          "Manage phone numbers and set the default number for sending messages",
        href: "/settings/phone-numbers",
        icon: Phone,
      },
      {
        title: "Contacts",
        description: "View and export all contacts as VCF for iPhone",
        href: "/settings/contacts",
        icon: Users,
      },
      {
        title: "Automation Rules",
        description: "Configure automated actions based on activity events",
        href: "/settings/automation",
        icon: Zap,
      },
    ],
  },
  {
    title: "Financial",
    items: [
      {
        title: "Billing Settings",
        description: "Manage billing pricing and subject-specific overrides",
        href: "/settings/billing",
        icon: CreditCard,
      },
      {
        title: "Pay tiers",
        description:
          "Configure staff pay tier ladder and advancement requirements",
        href: "/settings/pay-tiers",
        icon: TrendingUp,
      },
      {
        title: "Stripe Sync",
        description:
          "Sync Stripe customers to students and manage payment methods",
        href: "/settings/stripe-sync",
        icon: Link2,
      },
    ],
  },
  {
    title: "UCAT",
    items: [
      {
        title: "UCAT email campaigns",
        description:
          "Pause, preview, dry-run, and monitor lifecycle email and product-news coordination",
        href: "/settings/ucat-campaigns",
        icon: GraduationCap,
      },
      {
        title: "UCAT billing",
        description:
          "Subscription settings, prices, discounts, Free tier quotas, and quota resets",
        href: "/settings/ucat-billing",
        icon: GraduationCap,
      },
      {
        title: "UCAT skill trainers",
        description:
          "Enable trainers and configure timing, scoring, and speed bonuses",
        href: "/settings/ucat-skill-trainers",
        icon: GraduationCap,
      },
      {
        title: "UCAT generation",
        description:
          "Configure UCAT generation prompts, budgets, and review models",
        href: "/settings/ucat-generation",
        icon: GraduationCap,
      },
      {
        title: "Score projection",
        description:
          "Configure UCAT score estimates, evidence weights, and trajectory assumptions",
        href: "/settings/score-projection",
        icon: GraduationCap,
      },
      {
        title: "UCAT insight feedback",
        description:
          "Review votes, reasons, and comments on student-facing UCAT insights",
        href: "/settings/ucat-content-feedback",
        icon: GraduationCap,
      },
    ],
  },
  {
    title: "Learning",
    items: [
      {
        title: "Flashcard presets",
        description:
          "Manage versioned FSRS study presets and Subject assignments",
        href: "/settings/flashcards",
        icon: Layers3,
      },
    ],
  },
  {
    title: "System",
    items: [
      { title: "Deleted entities", description: "Review retained business records and restore eligible entities", href: "/settings/deleted-records", icon: FileStack },
      {
        title: "Policies",
        description: "Configure billing policy and other policy documents",
        href: "/settings/policies",
        icon: FileCheck,
      },
      {
        title: "Views",
        description: "Manage global and personal views",
        href: "/settings/quick-filters",
        icon: FileText,
      },
      {
        title: "Rich Text Templates",
        description:
          "Create and manage templates for issues, projects, tasks, and notes",
        href: "/settings/rich-text-templates",
        icon: FileStack,
      },
      {
        title: "Forms",
        description: "Create forms and publish respondent links",
        href: "/settings/forms",
        icon: ClipboardList,
      },
      {
        title: "Office print",
        description: "Control when tutors can send files to the office printer",
        href: "/settings/office-print",
        icon: Printer,
      },
    ],
  },
];
