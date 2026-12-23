import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { badgeMember, badgeStatus } from "../../../server/member-badge";
import styles from "./badge.module.css";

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
  const label =
    status === "active"
      ? "Active membership"
      : status === "overdue"
        ? "Membership dues overdue"
        : status === "inactive"
          ? "Inactive membership"
          : "Badge unavailable";

  return (
    <main className={styles.shell}>
      <section className={styles.card} aria-labelledby="verification-title">
        <header className={styles.identity}>
          <Image
            className={styles.crest}
            src="/logo.jpg"
            width={108}
            height={102}
            alt="FEDMOGA crest"
          />
          <p className={styles.association}>
            Federal Government Girls College Minjibir Old Girls Association
          </p>
          <h1 className={styles.heading} id="verification-title">
            Membership verification
          </h1>
          {member && (
            <>
              <h2 className={styles.name}>{member.name}</h2>
              <p className={styles.number}>Member ID {member.number}</p>
            </>
          )}
        </header>
        <div className={styles.result}>
          <strong
            className={`${styles.status} ${status ? styles[status] : ""}`}
          >
            {label}
          </strong>
          {member?.mode === "test" && <p>Test badge</p>}
          {!member && (
            <p>Contact FEDMOGA if you need help verifying this badge.</p>
          )}
          <Link href="/">FEDMOGA home</Link>
        </div>
      </section>
    </main>
  );
}
