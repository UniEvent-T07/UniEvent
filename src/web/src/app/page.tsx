import PublicCatalogue from "@/components/public-catalogue";
import { Catalogue } from "./_unievent/public";
import { PublicEventSource } from "./_unievent/shell";

export default function Home() {
  return (
    <PublicEventSource sample={<Catalogue />}>
      <div className="stack">
        <h1>Danh sách sự kiện công khai</h1>
        <PublicCatalogue />
      </div>
    </PublicEventSource>
  );
}
