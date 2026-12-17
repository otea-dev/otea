import { PageSection as Section } from '../components/PageSection.tsx';
import { t, useLanguage } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { openDialog } from './dialogs.ts';
import { KeptProjects } from './KeptProjects.tsx';

// Configuración's last word: the kept projects, and deleting this one, at the foot where nothing is
// pressed by chance. The desk's own: Configuración is not on the phone.
export function RemovalSection({ name, canWrite }: { name: string; canWrite: boolean }) {
  useLanguage();
  return (
    <>
      <KeptProjects />
      {canWrite ? (
        <Section name={t('prj.del.section')} sub={t('prj.del.sectionSub')}>
          <p className="pj-hint prj-first">{t('prj.del.text')}</p>
          <div className="pj-add pj-you-go">
            <Button
              size="sm"
              variant="quiet"
              className="prj-open-delete"
              onClick={() => openDialog({ kind: 'delete' })}
            >
              {t('prj.del.open', { name })}
            </Button>
          </div>
        </Section>
      ) : null}
    </>
  );
}
