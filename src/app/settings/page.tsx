import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { StorageStatus } from "@/components/StorageStatus";

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <StorageStatus />
      <Link
        href="/about"
        className="mt-4 flex h-14 items-center justify-between rounded-2xl border border-border bg-surface px-4 font-medium"
      >
        About &amp; licenses <span aria-hidden="true" className="text-muted">›</span>
      </Link>
    </>
  );
}
