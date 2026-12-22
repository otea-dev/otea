import { language } from '../../i18n/i18n.ts';

// The words of the recordings, the PDFs and the phone's review (M6), both languages, in one place.
// A plural has `one` and `other`, picked by {count}.
type Entry = string | { one: string; other: string };

const es: Record<string, Entry> = {
  // recordings
  'video.label': 'Video',
  'video.of': '{n} / {last}',
  'video.noRate':
    'Otea no pudo leer los fotogramas por segundo: se avanza de a 0,1 s, sin número de fotograma.',
  'video.frames': { one: '1 fotograma', other: '{count} fotogramas' },
  'video.moment': '{time} del video',
  'video.moment.before': '{time} del video de la ronda anterior',
  'video.ended': 'terminó',
  'video.box': 'Marcar una zona',
  'video.boxing': 'Arrastra sobre el video',
  'video.failed': 'Este navegador no puede reproducir este video.',
  'gif.tooBig':
    'Este GIF ocuparía {mb} MB al separar sus fotogramas: se reproduce tal cual, sin avanzar fotograma a fotograma.',
  'gif.tooBigPair':
    'Los dos GIF juntos ocuparían {mb} MB al separar sus fotogramas: este se reproduce tal cual.',
  'gif.tooBigFile': 'Este GIF pesa demasiado para separar sus fotogramas: se reproduce tal cual.',
  'gif.noDecoder': 'Este navegador no puede separar los fotogramas: el GIF se reproduce tal cual.',
  'gif.loading': 'Separando los fotogramas…',
  'gif.failed': 'No se pudieron separar los fotogramas: el GIF se reproduce tal cual.',
  // PDFs
  'pdf.comparing': 'Comparando páginas: {done} de {total}',
  'pdf.changed': 'Cambiaron',
  'pdf.unchanged': { one: 'Sin cambios: 1', other: 'Sin cambios: {count}' },
  'pdf.removed': { one: 'Se quitó la página {pages}', other: 'Se quitaron las páginas {pages}' },
  'pdf.none': 'Ninguna página cambió',
  'pdf.pictures': 'Páginas',
  'pdf.redline': 'Texto con cambios',
  'pdf.noText': 'Esta página no tiene texto que comparar.',
  'pdf.sameText': 'El texto es el mismo: cambió algo que se ve, no las palabras.',
  'pdf.was': 'era la página {n}',
  'pdf.cut': 'Solo se compararon las primeras {count} páginas.',
  'pdf.notCompared': 'sin comparar',
  'pdf.minimal': 'con cambios mínimos',
  'pdf.uncomparedPages': { one: '1 sin comparar', other: '{count} sin comparar' },
  'pdf.open': 'No se pudo abrir el PDF.',
  'pdf.list': 'Lista de páginas',
  'pdf.ins': 'agregado',
  'pdf.del': 'quitado',
  // the phone
  'phone.item': '{n} de {total}',
  'phone.prev': 'Anterior',
  'phone.next': 'Siguiente',
  'phone.list': 'Lo entregado',
  'phone.left': {
    one: 'queda 1 de {total} archivos',
    other: 'quedan {count} de {total} archivos',
  },
  'phone.seenAll': 'todo visto',
  'phone.mark': 'Nota aquí',
  'phone.notes': { one: '1 nota', other: '{count} notas' },
  'phone.notesNone': 'Notas',
  'phone.offline':
    'Sin conexión: puedes mirar y dejar notas; aprobar o devolver necesita tu equipo.',
  'phone.offlineNote':
    'Sin conexión: la nota queda en la cola de este teléfono y sale sola cuando tu equipo responda.',
  'phone.noQueue': 'No se pudo enviar: tu equipo no responde. Tu texto sigue aquí.',
  'phone.queueFull': 'La cola de este teléfono está llena. Tu texto sigue aquí.',
  'phone.queued': 'en cola',
  'phone.queuedNow': {
    one: '1 nota en cola: sale sola cuando tu equipo responda.',
    other: '{count} notas en cola: salen solas cuando tu equipo responda.',
  },
  'phone.refusedNotes': {
    one: '1 nota no se envió: mírala en Notas.',
    other: '{count} notas no se enviaron: míralas en Notas.',
  },
  'phone.cannotNote': 'Desde aquí no se pueden dejar notas.',
  'phone.sent': 'enviada',
  'phone.sending': 'enviando…',
  'phone.refused': 'no se envió: {message}',
  'phone.discard': 'Descartar',
  'phone.withdraw': 'Retirar',
  'phone.waitQueue': {
    one: 'Hay 1 nota en cola: sale cuando tu equipo responda. Devuelve cuando haya salido.',
    other:
      'Hay {count} notas en cola: salen cuando tu equipo responda. Devuelve cuando hayan salido.',
  },
  'phone.approveAnyway': 'Aprobar igual',
  'phone.unseen': {
    one: 'No revisaste 1 de {total} archivos',
    other: 'No revisaste {count} de {total} archivos',
  },
  'phone.flagged': { one: 'Marcaste 1 para cambiar', other: 'Marcaste {count} para cambiar' },
  'phone.left.notes': { one: 'dejaste 1 nota', other: 'dejaste {count} notas' },
  'phone.and': ' y ',
  'phone.again': 'Toca otra vez para aprobar igual.',
  'phone.warn.queued': {
    one: '1 nota sigue en cola, sin enviar',
    other: '{count} notas siguen en cola, sin enviar',
  },
  'phone.warn.unsent': { one: '1 nota sin enviar', other: '{count} notas sin enviar' },
  'phone.unsent': 'sin enviar',
  'phone.toSee': 'Falta ver: {sizes}',
  'phone.queuedIn': 'Nota en {id}',
};

const en: Record<string, Entry> = {
  'video.label': 'Video',
  'video.of': '{n} / {last}',
  'video.noRate':
    'Otea could not read the frames per second: it moves 0.1 s at a time, with no frame number.',
  'video.frames': { one: '1 frame', other: '{count} frames' },
  'video.moment': '{time} of the video',
  'video.moment.before': '{time} of the earlier round’s video',
  'video.ended': 'ended',
  'video.box': 'Mark a zone',
  'video.boxing': 'Drag on the video',
  'video.failed': 'This browser cannot play this video.',
  'gif.tooBig':
    'This GIF would take {mb} MB taken apart into its frames: it plays as it is, with no frame stepping.',
  'gif.tooBigPair':
    'The two GIFs together would take {mb} MB taken apart into frames: this one plays as it is.',
  'gif.tooBigFile': 'This GIF is too heavy to take apart into its frames: it plays as it is.',
  'gif.noDecoder': 'This browser cannot take the frames apart: the GIF plays as it is.',
  'gif.loading': 'Taking the frames apart…',
  'gif.failed': 'The frames could not be taken apart: the GIF plays as it is.',
  'pdf.comparing': 'Comparing pages: {done} of {total}',
  'pdf.changed': 'Changed',
  'pdf.unchanged': { one: 'Unchanged: 1', other: 'Unchanged: {count}' },
  'pdf.removed': { one: 'Page {pages} was removed', other: 'Pages {pages} were removed' },
  'pdf.none': 'No page changed',
  'pdf.pictures': 'Pages',
  'pdf.redline': 'Text with changes',
  'pdf.noText': 'This page has no text to compare.',
  'pdf.sameText': 'The words are the same: something you see changed, not the text.',
  'pdf.was': 'was page {n}',
  'pdf.cut': 'Only the first {count} pages were compared.',
  'pdf.notCompared': 'not compared',
  'pdf.minimal': 'minimal changes',
  'pdf.uncomparedPages': { one: '1 not compared', other: '{count} not compared' },
  'pdf.open': 'The PDF could not be opened.',
  'pdf.list': 'List of pages',
  'pdf.ins': 'added',
  'pdf.del': 'removed',
  'phone.item': '{n} of {total}',
  'phone.prev': 'Previous',
  'phone.next': 'Next',
  'phone.list': 'What was delivered',
  'phone.left': { one: '1 of {total} files left', other: '{count} of {total} files left' },
  'phone.seenAll': 'all seen',
  'phone.mark': 'Note here',
  'phone.notes': { one: '1 note', other: '{count} notes' },
  'phone.notesNone': 'Notes',
  'phone.offline':
    'Offline: you can look and leave notes; approving or sending back needs your computer.',
  'phone.offlineNote':
    'Offline: the note waits in this phone’s queue and goes on its own when your computer answers.',
  'phone.noQueue': 'It was not sent: your computer does not answer. Your words are still here.',
  'phone.queueFull': 'This phone’s queue is full. Your words are still here.',
  'phone.queued': 'queued',
  'phone.queuedNow': {
    one: '1 note is queued: it goes on its own when your computer answers.',
    other: '{count} notes are queued: they go on their own when your computer answers.',
  },
  'phone.refusedNotes': {
    one: '1 note was not sent: see it under Notes.',
    other: '{count} notes were not sent: see them under Notes.',
  },
  'phone.cannotNote': 'Notes cannot be left from here.',
  'phone.sent': 'sent',
  'phone.sending': 'sending…',
  'phone.refused': 'not sent: {message}',
  'phone.discard': 'Discard',
  'phone.withdraw': 'Withdraw',
  'phone.waitQueue': {
    one: '1 note is queued: it goes when your computer answers. Send back once it has gone.',
    other:
      '{count} notes are queued: they go when your computer answers. Send back once they have.',
  },
  'phone.approveAnyway': 'Approve anyway',
  'phone.unseen': {
    one: 'You did not look at 1 of {total} files',
    other: 'You did not look at {count} of {total} files',
  },
  'phone.flagged': { one: 'You marked 1 to change', other: 'You marked {count} to change' },
  'phone.left.notes': { one: 'you left 1 note', other: 'you left {count} notes' },
  'phone.and': ' and ',
  'phone.again': 'Tap again to approve anyway.',
  'phone.warn.queued': {
    one: '1 note is still queued, not sent',
    other: '{count} notes are still queued, not sent',
  },
  'phone.warn.unsent': { one: '1 note not sent', other: '{count} notes not sent' },
  'phone.unsent': 'not sent',
  'phone.toSee': 'Still to see: {sizes}',
  'phone.queuedIn': 'Note on {id}',
};

export function mv(key: string, params: Record<string, string | number> = {}): string {
  const entry = (language() === 'es' ? es : en)[key];
  if (entry === undefined) return key;
  const text =
    typeof entry === 'string' ? entry : Number(params.count) === 1 ? entry.one : entry.other;
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''));
}
