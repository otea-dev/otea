# Dictation

Speak and Otea writes the words where you are typing. The speech model runs on your own device: the audio is turned into text there, and is not sent or stored.

## Where you find it

A microphone stands beside:

- the box where you write to your assistant, on the desk and on the phone;
- on the phone, the quick note, the answer to an agent's question, the note you send back with an item and the note to the agent at work.

The browser gives the microphone only to a secure page. That is the desk on your computer (`127.0.0.1`), the desktop app, and a phone reached [through Tailscale](phone.md) (HTTPS). Over the home network (plain HTTP) a phone has no microphone button.

## The first time

Tapping the microphone says what will be downloaded and how large it is, and asks. Nothing is downloaded before you say yes.

The model comes from its public repository on Hugging Face, at one pinned version. Each part is checked against its SHA-256 as it arrives and kept in the browser. A download that stops goes on where it was. Once it is downloaded, the next tap listens.

## Dictating

Tap the microphone and speak. The words appear as you go:

- **Provisional** words, the last seconds heard, are in italics with a dotted underline. They can change.
- **Firm** words, after a pause, are plain text.

**Done** (or a second tap on the microphone) puts the words where your cursor was when you started, and you can edit them. On a computer, Ctrl+Z (Cmd+Z) takes them back, as it takes back typing. **Cancel**, Esc or the box's own Cancel leaves what you had typed as it was. Nothing is ever sent until you send it.

## If something takes you away

From the tap until the microphone is open, the box says it is getting ready. If you close or leave the box, open another topic, switch away or cancel then, the microphone never opens.

Once it is listening, Otea listens only while that box is on screen. When the box goes, for whatever reason, the microphone closes, and what had been heard stays with that box:

- If you switch to another app or tab, or lock the phone, it is written in the box at once.
- If you open another topic or view, or close the panel the box is in, it is there when you open that box again: in the topic where you started, never in another. A topic joined into another takes it along.
- While the box is not there, Otea shows **What you dictated**, with **Copy** and **Discard**. So nothing is lost when a box does not come back (a question already answered, an item that moved on).
- If the microphone is unplugged, blocked or taken by another app, the dictation ends, says so, and writes what it had heard.

Closing or reloading the page while it listens loses what was not written yet. A few minutes without use, or half a minute after the page goes out of sight, the model is taken out of memory.

## The models

Choose one in **Preferences › Dictation**, which also says what is on the device and deletes it.

| Model | Download | What to expect | Licence |
| --- | --- | --- | --- |
| Parakeet v3 (the default) | 670 MB | More accurate. Recognizes 25 languages by itself. Needs more memory: about 2 GB in a desktop browser while it is loaded. | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/), by NVIDIA |
| Whisper base (light) | 78 MB | Quicker to download and to run, with more mistakes. Writes in the language of the interface (English or Spanish). | [MIT](https://github.com/openai/whisper/blob/main/LICENSE), by OpenAI |

A model that does not answer is stopped by itself, and so is one the device has no memory for. Otea then offers the light one. The model is also checked each time it is loaded: a part damaged on the device is thrown away and only that part is downloaded again.

## With no connection

A downloaded model needs no internet. On a phone, the installed app also dictates with the computer off; what you write then is kept as any quick note is (see [the phone](phone.md)).
