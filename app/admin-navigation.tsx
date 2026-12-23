"use client";
import { useState } from "react";
export const adminGroups = [
  {
    title: "Registrations",
    items: {
      registrations: "All Registrations",
      duplicateReview: "Review Duplicates",
      incomplete: "Pending & Incomplete",
      manual: "Previous Payments to Approve",
      registrationReports: "Reports & Export",
      builder: "Registration Form",
    },
  },
  {
    title: "Members",
    items: {
      memberships: "All Members",
      duesRenewals: "Dues & Renewals",
      reports: "Reports & Export",
    },
  },
  {
    title: "Administration",
    items: {
      settings: "Registration & Payment Settings",
      membershipSettings: "Membership Settings",
      emailAnalysis: "Email analysis",
      users: "Admin Users",
      recycleBin: "Recycle Bin",
      account: "My Account",
    },
  },
];
export default function AdminNavigation({
  tab,
  superAdmin,
  onSelect,
  onSignOut,
}: {
  tab: string;
  superAdmin: boolean;
  onSelect: (key: string) => void;
  onSignOut: () => void;
}) {
  const [mobile, setMobile] = useState(false);
  const activeTab = tab === "payments" ? "registrationReports" : tab;
  return (
    <aside
      className={"sidebar grouped-sidebar" + (mobile ? " menu-open" : "")}
      aria-label="Admin menu"
    >
      <button
        className="dashboard-menu"
        onClick={() => {
          onSelect("dashboard");
          setMobile(false);
        }}
        aria-current={tab === "dashboard" ? "page" : undefined}
      >
        Dashboard
      </button>
      <button
        className="sidebar-toggle"
        aria-expanded={mobile}
        onClick={() => setMobile(!mobile)}
      >
        {mobile ? "Close menu" : "Open menu"}
      </button>
      <nav className="sidebar-groups">
        {adminGroups.map((g) => (
          <details
            key={g.title}
            open={Object.keys(g.items).includes(activeTab)}
          >
            <summary>{g.title}</summary>
            <div className="submenu">
              {Object.entries(g.items)
                .filter(([key]) => key !== "emailAnalysis" || superAdmin)
                .map(([key, label]) => (
                  <button
                    key={key}
                    className={activeTab === key ? "active" : ""}
                    aria-current={activeTab === key ? "page" : undefined}
                    onClick={() => {
                      onSelect(key);
                      setMobile(false);
                    }}
                  >
                    {label}
                  </button>
                ))}
            </div>
          </details>
        ))}
        <button onClick={onSignOut}>Sign Out</button>
      </nav>
    </aside>
  );
}
