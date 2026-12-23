# Dictation

Speak and Otea writes the words where you are typing. Your computer, the one running Otea, turns the audio into text: from a paired phone the audio goes to your computer and nowhere else. It is kept in memory only while it is turned into text: Otea never writes it, logs it or sends it on (your system may still put memory on disk by itself, when it swaps or hibernates). If you prefer, a device can run the model itself (below).

## Where you find it

A microphone stands beside:

- the box where you write to your assistant, on the desk and on the phone;
- on the phone, the quick note, the answer to an agent's question, the note you send back with an item and the note to the agent at work.

The browser gives the microphone only to a secure page. That is the desk on your computer (`127.0.0.1`), the desktop app, and a phone reached [through Tailscale](phone.md) (HTTPS). Over the home network (plain HTTP) a phone has no microphone button.

## The first time

Tapping the microphone opens a small window by it (a sheet on a phone) with the models to choose from: the recommended one marked, each with one line about it and its size, and a button that downloads the chosen one. Nothing is downloaded before you say yes, from the desk or from the phone. While it downloads, a ring around the microphone fills, a second box over the message box says how far along it is, and you can go on writing. When it is done it says it is ready; it does not start listening by itself.

The model comes from its public repository on Hugging Face, at one pinned version. Each part is checked against its SHA-256 as it arrives and kept in the Otea home (`~/.otea/voice`), one copy for the desk and every phone. A download that stops goes on where it was. Once it is downloaded, the next tap listens.

## Dictating

Tap the microphone and speak. The words are written straight into the box, at your cursor (over what you had selected), as they are heard. The last seconds, which can still change, are underlined with dots; after a pause they are firm and the underline goes. Meanwhile the microphone takes your colour, and a second box rises over the one you write in, which does not change: it says it is listening and for how long, with a button to stop. Tap the microphone, or that button, to end it. Esc ends it too, and keeps the words.

You can go on writing, moving the cursor, deleting and pasting anywhere while it listens: nothing you do is undone or written over, and the words that come go on where the dictation was. Touching the underlined words makes them yours: they are not changed again.

**Send** (or Enter) while it listens ends the listening and waits a few seconds at most for the last words, saying so on the button. The conversation then sends what you see; words that come after that wait stay in its box, not sent. A box that closes when it sends (a note, an answer, a capture) does not send while words are still missing: it stays open, Otea says they are still being written, and you send again when they are in. A box you closed and opened again is the same box: it does not go past its own words either. If the last words cannot be written (the dictation fails while it waits, or your computer does not answer when the wait ends), nothing is sent from any box: it stays as it is, and Otea says why. If you cancel while it waits, nothing is sent; neither if you leave the box, and Otea says so. Nothing is ever sent until you send it.

On a computer, Ctrl+Z (Cmd+Z) takes the dictation back one phrase at a time, as it takes back typing. If you typed right after a phrase, your words are taken back with it. A box you left to write somewhere else while it listened cannot be undone.

## If the connection drops

The page keeps the audio that is not written firm yet, in memory, and sends it again when the computer answers. A computer that restarted half way is given that audio again. If the computer cannot be reached for about 20 seconds, the dictation ends and says so. The words heard so far stay in the box, the provisional ones too, and the page keeps the audio that was not written firm. **Try again**, or the microphone, gives it to the computer once it answers, and its words take the place of the provisional ones. A send that was waiting for those words does not go without them. The audio is kept the same way when the computer is taking other dictations, or another window of the device took this one over: a later try can get past those. It is only in the page's memory, ten minutes of it at most (past that the oldest is let go, and Otea says only the last is still there): closing or reloading the page drops it, and the words already written stay. With the computer out of reach dictation does not start, as messages cannot be sent then either.

Closing the box, leaving its view or opening another topic does not drop that audio: Otea then says that the last words are not written yet, with **Try again** and **Discard**, and what a try writes waits for its box. **Discard**, closing the dictation's notice or cancelling the box lets it go. So does choosing another model or another place to run it, or removing the model, and Otea says so. While the audio is held, a box that closes when it sends does not send: try again, or close or discard the notice to send without those words. The conversation sends what you see, and a try then writes only what came after.

When the computer lacks the memory for the model, or the model stops answering or fails, trying again would end the same way: the dictation ends and says so, the words heard so far stay in the box, the audio not yet written is let go, and Otea says that part of what you said last may not be written. Where the larger model was in use, Otea then offers the light one. A model found damaged or missing lets that audio go too.

The computer ends a dictation nothing arrives for in 15 seconds (a phone that slept or closed) and throws its audio away. Tapping the microphone in another window of the same device takes the dictation over: the first window ends, keeps what it had heard and says the dictation goes on in the other one.

## If something takes you away

From the tap until the microphone is open, the box over it says it is getting ready. If you close or leave the box, open another topic, switch away or tap again then, the microphone never opens.

Once it is listening, Otea listens only while that box is on screen. Scrolling it out of sight does not end it: a **Stop** button stays on screen meanwhile. When the box goes, for whatever other reason, the microphone closes, and what had been heard stays with that box:

- If you switch to another app or tab, or lock the phone, it is written in the box at once.
- If you open another topic or view, or close the panel the box is in, it is there when you open that box again: in the topic where you started, never in another. A topic joined into another takes it along.
- While the box is not there, Otea shows **What you dictated**, with **Copy** and **Discard**. So nothing is lost when a box does not come back (a question already answered, an item that moved on).
- If the microphone is unplugged, blocked or taken by another app, the dictation ends, says so, and writes what it had heard.

Closing or reloading the page while it listens loses what was not written yet.

## The models

Choose one in **Preferences › Dictation**, which also says what your computer has. A model on your computer is deleted there: a paired phone can ask for the download, not delete it.

| Model | Download | What to expect | Licence |
| --- | --- | --- | --- |
| Parakeet v3 (the default) | 670 MB | More accurate. Recognizes 25 languages by itself. Needs about 2 GB of memory on your computer while it is loaded. | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/), by NVIDIA |
| Whisper base (light) | 78 MB | Quicker to download and to load, about 0.5 GB of memory, with more mistakes. Writes in the language of the interface (English or Spanish). | [MIT](https://github.com/openai/whisper/blob/main/LICENSE), by OpenAI |

On your computer the model runs on the CPU, in a process of its own with low priority, on half its cores (eight at most). A few minutes after the last dictation it is ended and its memory given back. The computer takes one dictation per device and two at once, with one model in memory: while one device is dictating, a second one uses that model, whichever it chose. A model that does not answer is stopped by itself, and so is one there is no memory for. Otea then offers the light one. The model is also checked each time it is loaded: a damaged part is thrown away and only that part is downloaded again. A very old processor without WebAssembly's vector instructions (SIMD) cannot run the models: Otea says so before anything is downloaded.

## In the device instead

**Preferences › Dictation › This device** runs the model in the browser of that device instead: it downloads its own copy there, the audio does not leave the device, and it needs no computer. On a phone this is not the better choice: Parakeet often does not fit in a phone's memory or is slower than speech, and Whisper gets more words wrong.

A model downloaded to a device needs no internet. On a phone, the installed app that dictates on the device also dictates with the computer off; what you write then is kept as any quick note is (see [the phone](phone.md)).
