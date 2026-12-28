import Link from "next/link";
import { AccentPicker } from "@/components/AccentPicker";
import { BackupSection } from "@/components/BackupSection";
import { PageHeader } from "@/components/PageHeader";
import { SettingsForm } from "@/components/SettingsForm";
import { StrongImportSection } from "@/components/StrongImportSection";
import { StorageStatus } from "@/components/StorageStatus";

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <SettingsForm />
      <AccentPicker />
      <StrongImportSection />
      <BackupSection />
      <div className="mt-4"><StorageStatus /></div>
      <Link
        href="/about"
        className="mt-4 flex h-14 items-center justify-between rounded-2xl border border-border bg-surface px-4 font-medium"
      >
        About &amp; licenses <span aria-hidden="true" className="text-muted">›</span>
      </Link>
    </>
  );
}
