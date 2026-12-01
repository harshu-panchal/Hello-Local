import DeliveryProviderCard from "../../components/DeliveryProviderCard";
import AdloggsStatusCard from "../../components/AdloggsStatusCard";
import { PageHeader } from "./deliveryPartnerUi";

/** Delivery Partner → Setup & Health: provider switch and the technical Adloggs checks (rarely needed). */
export default function DeliveryPartnerSetup() {
  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader title="Setup & Health" subtitle="Which delivery service is active, and the technical Adloggs checks. Rarely needed day to day." crumb="Setup & Health" />
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
        <DeliveryProviderCard />
        <div className="xl:col-span-2 rounded-2xl border border-neutral-200/80 bg-white p-4 sm:p-5 shadow-sm text-xs sm:text-sm text-neutral-600 space-y-1.5">
          <h2 className="text-sm sm:text-base font-bold text-neutral-900">Current settings</h2>
          <p><span className="font-semibold text-neutral-800">Pickup window:</span> Adloggs should collect an order within the pickup window after the store marks it ready (set on the server).</p>
          <p><span className="font-semibold text-neutral-800">Cash on delivery:</span> shown as "Cash on delivery: Ready" below when switched on for Adloggs.</p>
          <p><span className="font-semibold text-neutral-800">Status updates:</span> Adloggs sends them automatically; the server also checks every order regularly.</p>
          <p className="text-neutral-400">These are server settings and can only be changed by your developer.</p>
        </div>
      </div>
      <AdloggsStatusCard />
    </div>
  );
}
