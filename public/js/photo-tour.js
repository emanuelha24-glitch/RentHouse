// Full-screen photo tour: an overview of the apartment's areas, then the photos of one area.
import { $, $$ } from './util.js';

export function initPhotoTour() {
  const dlg = $('#tour');
  if (!dlg) return;
  const back = $('[data-tour-back]', dlg);
  const body = $('.tour__body', dlg);
  const overview = $('[data-view="overview"]', dlg);
  const areas = $$('[data-view="area"]', dlg);

  const showOverview = () => {
    overview.hidden = false;
    areas.forEach((a) => { a.hidden = true; });
    back.hidden = true;
    body.scrollTop = 0;
  };
  const showArea = (id) => {
    const target = areas.find((a) => a.dataset.areaId === id);
    if (!target) return;
    overview.hidden = true;
    areas.forEach((a) => { a.hidden = a !== target; });
    back.hidden = false;
    body.scrollTop = 0;
    $('.tour__chip.is-active', target)?.scrollIntoView({ inline: 'center', block: 'nearest' });
    $('h2', target).focus?.();
  };

  // A tour with a single area opens straight on its photos.
  const open = () => {
    if (areas.length === 1) { showArea(areas[0].dataset.areaId); back.hidden = true; } else showOverview();
    dlg.showModal();
    document.documentElement.classList.add('no-scroll');
  };

  $$('[data-open-tour]').forEach((b) => b.addEventListener('click', open));
  dlg.addEventListener('click', (e) => {
    const area = e.target.closest('[data-area]');
    if (area) showArea(area.dataset.area);
  });
  back.addEventListener('click', showOverview);
  $('[data-tour-close]', dlg).addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => document.documentElement.classList.remove('no-scroll'));
}
