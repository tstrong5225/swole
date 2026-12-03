import { PageHeader } from "@/components/PageHeader";
import { StorageStatus } from "@/components/StorageStatus";

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <StorageStatus />
    </>
  );
}
