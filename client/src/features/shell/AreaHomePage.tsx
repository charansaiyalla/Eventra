import type { LucideIcon } from 'lucide-react';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState } from '@/components/feedback/states';

interface AreaHomePageProps {
  eyebrow: string;
  title: string;
  description: string;
  emptyTitle: string;
  emptyDescription: string;
  icon: LucideIcon;
}

/** Placeholder landing page for an application area until its features exist. */
export function AreaHomePage(props: AreaHomePageProps) {
  return (
    <PageContainer>
      <PageHeader eyebrow={props.eyebrow} title={props.title} description={props.description} />
      <EmptyState icon={props.icon} title={props.emptyTitle} description={props.emptyDescription} />
    </PageContainer>
  );
}
