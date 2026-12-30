import { PageHeader } from "@/components/PageHeader";
import { ProgressView } from "@/components/ProgressView";

export default function Page() {
  return (
    <>
      <PageHeader title="Progress">Charts and records from your finished workouts</PageHeader>
      <ProgressView />
    </>
  );
}
