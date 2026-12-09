import { EmptyState, PageHeader } from '../ui/states';
import { NAV_ITEMS } from './nav';

/** Placeholder for modules delivered in later phases, so navigation never 404s. */
export function ComingSoon({ href }: { href: string }) {
  const item = NAV_ITEMS.find((i) => i.href === href);
  const title = item?.label ?? 'Coming soon';
  return (
    <>
      <PageHeader title={title} />
      <EmptyState
        title={`${title} is not built yet`}
        description={
          item ? `This module is delivered in Phase ${item.phase} of the backlog.` : undefined
        }
      />
    </>
  );
}
