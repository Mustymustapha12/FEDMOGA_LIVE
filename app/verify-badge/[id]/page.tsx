import type { Metadata } from "next";
import { badgeMember, badgeStatus } from "../../../server/member-badge";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Verify FEDMOGA membership",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function VerifyBadge({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const member = await badgeMember((await params).id);
  const status = member ? await badgeStatus(member) : null;
  return (
    <main className="container">
      <section className="card">
        <h1>Verify FEDMOGA membership</h1>
        {member ? (
          <>
            <h2>{member.name}</h2>
            <p>Member ID {member.number}</p>
            <p>
              <strong>
                {member.mode === "test" ? "Test badge · " : ""}
                {status === "active"
                  ? "Active membership"
                  : status === "overdue"
                    ? "Membership dues overdue"
                    : "Inactive membership"}
              </strong>
            </p>
          </>
        ) : (
          <p>This badge is unavailable.</p>
        )}
      </section>
    </main>
  );
}
