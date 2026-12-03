import { HistoryList } from "@/components/HistoryList";
import { PageHeader } from "@/components/PageHeader";

export default function Page() {
  return (
    <>
      <PageHeader title="History" />
      <HistoryList />
    </>
  );
}
