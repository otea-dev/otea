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
  'video.ended': 'terminó',
  'video.box': 'Marcar una zona',
  'video.boxing': 'Arrastra sobre el video',
  'video.earlierFailed': 'No se pudo abrir la versión anterior.',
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
  'pdf.changedOnly': 'Cambiadas',
  'pdf.allPages': 'Todas',
  'pdf.redline': 'Texto con cambios',
  'pdf.noText': 'Esta página no tiene texto que comparar.',
  'pdf.sameText': 'El texto es el mismo: cambió algo que se ve, no las palabras.',
  'pdf.was': 'era la página {n}',
  'pdf.cut': 'Solo se compararon las primeras {count} páginas.',
  'pdf.notCompared': 'sin comparar',
  'pdf.minimal': 'con cambios mínimos',
  'pdf.uncomparedPages': { one: '1 sin comparar', other: '{count} sin comparar' },
  'pdf.list': 'Lista de páginas',
  'pdf.ins': 'agregado',
  'pdf.del': 'quitado',
  // the phone
  'phone.list': 'Lo entregado',
  'phone.left': { one: 'queda 1 de {total}', other: 'quedan {count} de {total}' },
  'phone.cant': 'no se puede ver',
  'phone.seenAll': 'todo visto',
  'phone.mark': 'Nota aquí',
  'phone.open': 'Abrir',
  'phone.openCompare': 'Abrir y comparar',
  'phone.compare': 'Comparar',
  'phone.zones': 'Cambios',
  'phone.view': 'Ver',
  'phone.pages': { one: '1 página', other: '{count} páginas' },
  'phone.cannotShow': { one: '1 no se puede ver', other: '{count} no se pueden ver' },
  'phone.yourNote': 'Tu nota',
  'phone.others': 'Otros archivos del ítem ({count})',
  'unshown.freed': 'El archivo se quitó para liberar espacio.',
  'unshown.freed.round': 'El archivo de la ronda {n} se quitó para liberar espacio.',
  'unshown.freed.then': 'Mientras siga en la papelera, puedes recuperarlo desde el escritorio.',
  'unshown.changed': 'Este no es el archivo que se entregó.',
  'unshown.changed.then':
    'Lo que Otea guardaba cambió después. Devuélvelo y pide el archivo otra vez.',
  'unshown.offline': 'Sin conexión: este archivo no está en el teléfono.',
  'unshown.offline.then': 'Vuelve a probar cuando tu equipo responda.',
  'unshown.failed': 'No se pudo abrir este archivo.',
  'unshown.failed.then': 'Prueba otra vez, o míralo en el escritorio.',
  'unshown.stale': 'Otea se actualizó desde que se abrió esta página.',
  'unshown.stale.then': 'Recarga para ver el archivo.',
  'unshown.large': 'Es demasiado grande para verlo aquí.',
  'unshown.large.then': 'Descárgalo para verlo entero.',
  'unshown.retry': 'Reintentar',
  'unshown.download': 'Descargar',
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
  'phone.sent': 'guardada',
  'phone.sending': 'enviando…',
  'phone.refused': 'no se envió: {message}',
  'phone.discard': 'Descartar',
  'phone.moved': 'no se envió: no se escribió sobre la entrega que hay ahora',
  'phone.moveHere': 'Ponerla en esta ronda',
  'phone.notTakenBack': 'ya había llegado y no se pudo retirar',
  'phone.understood': 'Entendido',
  'phone.movedSince':
    'El ítem cambió desde que abriste esta revisión: no se envió nada. Vuelve a mirarlo.',
  'phone.withdraw': 'Retirar',
  'phone.waitQueue': {
    one: 'Hay 1 nota en cola: sale cuando tu equipo responda. Devuelve cuando haya salido.',
    other:
      'Hay {count} notas en cola: salen cuando tu equipo responda. Devuelve cuando hayan salido.',
  },
  'phone.waitQueueApprove': {
    one: 'Hay 1 nota en cola: sale cuando tu equipo responda. Aprueba cuando haya salido.',
    other:
      'Hay {count} notas en cola: salen cuando tu equipo responda. Aprueba cuando hayan salido.',
  },
  'phone.warn.unsent': { one: '1 nota sin enviar', other: '{count} notas sin enviar' },
  'phone.warn.older': {
    one: '1 nota sin enviar es de una entrega anterior.',
    other: '{count} notas sin enviar son de una entrega anterior.',
  },
  'phone.listRest': 'El resto',
  'phone.unsent': 'sin enviar',
  'phone.unsentOlder': 'sin enviar, de una entrega anterior',
  'phone.older': 'La escribiste sobre una entrega anterior.',
  'phone.marksRetry': 'Otea aún no guardó lo que marcaste: lo intenta otra vez.',
  'phone.overruled': 'Se marcó «Hay que cambiarlo» después en el escritorio: se muestra eso.',
  'phone.lostVerdicts': {
    one: '1 veredicto que diste sobre una entrega anterior no se guardó.',
    other: '{count} veredictos que diste sobre una entrega anterior no se guardaron.',
  },
  'phone.flaggedSince':
    'En el equipo hay un archivo marcado «Hay que cambiarlo». Míralo antes de aprobar.',
  'phone.toSee': 'Falta ver: {sizes}',
  'phone.queuedIn': 'Nota en {id}',
};

const en: Record<string, Entry> = {
  'video.label': 'Video',
  'video.of': '{n} / {last}',
  'video.noRate':
    'Otea could not read the frames per second: it moves 0.1 s at a time, with no frame number.',
  'video.frames': { one: '1 frame', other: '{count} frames' },
  'video.ended': 'ended',
  'video.box': 'Mark a zone',
  'video.boxing': 'Drag on the video',
  'video.earlierFailed': 'The earlier version could not be opened.',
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
  'pdf.changedOnly': 'Changed',
  'pdf.allPages': 'All',
  'pdf.redline': 'Text with changes',
  'pdf.noText': 'This page has no text to compare.',
  'pdf.sameText': 'The words are the same: something you see changed, not the text.',
  'pdf.was': 'was page {n}',
  'pdf.cut': 'Only the first {count} pages were compared.',
  'pdf.notCompared': 'not compared',
  'pdf.minimal': 'minimal changes',
  'pdf.uncomparedPages': { one: '1 not compared', other: '{count} not compared' },
  'pdf.list': 'List of pages',
  'pdf.ins': 'added',
  'pdf.del': 'removed',
  'phone.list': 'What was delivered',
  'phone.left': { one: '1 of {total} left', other: '{count} of {total} left' },
  'phone.cant': 'cannot be shown',
  'phone.seenAll': 'all seen',
  'phone.mark': 'Note here',
  'phone.open': 'Open',
  'phone.openCompare': 'Open and compare',
  'phone.compare': 'Compare',
  'phone.zones': 'Changes',
  'phone.view': 'View',
  'phone.pages': { one: '1 page', other: '{count} pages' },
  'phone.cannotShow': { one: '1 cannot be shown', other: '{count} cannot be shown' },
  'phone.yourNote': 'Your note',
  'phone.others': 'The item’s other files ({count})',
  'unshown.freed': 'The file was removed to free space.',
  'unshown.freed.round': 'The file from round {n} was removed to free space.',
  'unshown.freed.then': 'While it is in the trash, you can bring it back from the desk.',
  'unshown.changed': 'This is not the file that was handed in.',
  'unshown.changed.then':
    'What Otea stored was changed afterwards. Send it back and ask for the file again.',
  'unshown.offline': 'No connection: this file is not on the phone.',
  'unshown.offline.then': 'Try again when your computer answers.',
  'unshown.failed': 'This file could not be opened.',
  'unshown.failed.then': 'Try again, or look at it on the desk.',
  'unshown.stale': 'Otea was updated since this page was opened.',
  'unshown.stale.then': 'Reload to see the file.',
  'unshown.large': 'It is too large to be shown here.',
  'unshown.large.then': 'Download it to see it whole.',
  'unshown.retry': 'Retry',
  'unshown.download': 'Download',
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
  'phone.sent': 'saved',
  'phone.sending': 'sending…',
  'phone.refused': 'not sent: {message}',
  'phone.discard': 'Discard',
  'phone.moved': 'not sent: it was not written on the delivery that is there now',
  'phone.moveHere': 'Put it in this round',
  'phone.notTakenBack': 'it had already arrived and could not be taken back',
  'phone.understood': 'OK',
  'phone.movedSince':
    'The item changed since you opened this review: nothing was sent. Look again.',
  'phone.withdraw': 'Withdraw',
  'phone.waitQueue': {
    one: '1 note is queued: it goes when your computer answers. Send back once it has gone.',
    other:
      '{count} notes are queued: they go when your computer answers. Send back once they have.',
  },
  'phone.waitQueueApprove': {
    one: '1 note is queued: it goes when your computer answers. Approve once it has gone.',
    other: '{count} notes are queued: they go when your computer answers. Approve once they have.',
  },
  'phone.warn.unsent': { one: '1 note not sent', other: '{count} notes not sent' },
  'phone.warn.older': {
    one: '1 note not sent is from an earlier hand-in.',
    other: '{count} notes not sent are from an earlier hand-in.',
  },
  'phone.listRest': 'The rest',
  'phone.unsent': 'not sent',
  'phone.unsentOlder': 'not sent, from an earlier hand-in',
  'phone.older': 'You wrote it on an earlier hand-in.',
  'phone.marksRetry': 'Otea has not kept what you marked yet: it tries again.',
  'phone.overruled': '«Needs a change» was marked later on the desk: that is what you see.',
  'phone.lostVerdicts': {
    one: '1 verdict you gave on an earlier delivery was not saved.',
    other: '{count} verdicts you gave on an earlier delivery were not saved.',
  },
  'phone.flaggedSince':
    'A file is marked «Needs a change» on the computer. Look at it before approving.',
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
