"use client";
import { useState, useEffect } from "react";
export default function AdminDashboard() {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/admin/members/state", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw Error(d.error);
        setData(d);
      })
      .catch((e) => setError(String(e)));
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>Loading membership overview…</p>;
  const online = Number(data.registrationReceipts?.onlineKobo ?? 0);
  const bank = Number(data.registrationReceipts?.bankKobo ?? 0);
  const duesOnline = Number(data.duesReceipts?.onlineKobo ?? 0);
  const duesBank = Number(data.duesReceipts?.bankKobo ?? 0);
  const money = (kobo: number) => "₦" + (kobo / 100).toLocaleString("en-NG");
  return (
    <>
      <h2>Payments received · {data.mode}</h2>
      <div className="grid dashboard-grid">
        {[
          ["Registration via Paystack", online],
          ["Registration by bank transfer", bank],
          ["Total registration payments", online + bank],
          ["Dues via Paystack", duesOnline],
          ["Dues by bank transfer", duesBank],
          ["Total payments received", online + bank + duesOnline + duesBank],
        ].map(([label, amount]) => (
          <div className="metric" key={label}>
            <small>{label}</small>
            <strong>{money(Number(amount))}</strong>
          </div>
        ))}
      </div>
      <h2>Membership overview · {data.mode}</h2>
      <div className="grid dashboard-grid">
        {[
          ["Members", data.report.total],
          ["Paid membership", data.report.active],
          ["Overdue dues", data.report.overdue],
          ["Inactive members", data.report.inactive],
          [
            "Dues collected",
            "₦" + Number(data.report.collections).toLocaleString("en-NG"),
          ],
          [
            "Outstanding dues",
            "₦" + Number(data.report.outstanding).toLocaleString("en-NG"),
          ],
        ].map(([label, value]) => (
          <div className="metric" key={label}>
            <small>{label}</small>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <p>{data.report.outstandingNote}</p>
    </>
  );
}
