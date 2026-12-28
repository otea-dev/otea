# Sending feedback

People the author of Otea has invited can send what fails or what they would like from inside Otea, with a picture they mark. Each comment arrives in a private repository that only the author reads. Without an invitation there is no button and nothing is sent.

## Who has the button

**Send feedback** is in the desk's side menu, above Preferences, and on a paired phone it is a row of the **Panel** sheet. A page that failed to draw offers it too. It shows only while this computer holds an invitation that works, and only in an Otea that has a service to send to.

## Accepting an invitation

The author gives you a code. On your computer, open **Preferences**, find **Invitation**, press **I have an invitation**, paste the code and press **Accept**. Hyphens, spaces and lower case are fine. Otea asks the service whether the code works before keeping it, then says whom it is for.

Only the signed-in desk on your computer saves or removes an invitation: a paired phone, an agent's command and an agent's tool cannot. The invitation is kept for this computer, so it stays after an update and a paired phone has the button too.

## The picture

A comment can carry up to three pictures, or none.

- **In the desktop app**, pressing the button first takes a picture of Otea's own window, never of your screen or of other programs.
- **In a browser**, **Capture the screen** asks you to share a browser tab, takes one picture of it and stops sharing. Otea's feedback window is hidden meanwhile. A whole screen or another window is not taken.
- **Anywhere**, you can choose a picture of your own. On a computer you can also drop or paste one. A phone has no capture: attach a picture.

**Mark or cover** opens the picture. A mark points at something, with a note; up to 20 on each picture. A cover paints over what you do not want to be seen: it is painted into the picture that leaves, so what was under it is not sent. Every picture is drawn again before it leaves, which drops the camera's data and the place where it was taken, and is made smaller if it has to be. **Use another picture** replaces the one you have.

## What is sent

Before **Send**, the window shows **This is what gets sent**, and only what is there is sent:

- what it is: a bug, a suggestion, a question (something that is not clear to you) or a comment;
- your message;
- your pictures, as they will leave, and the notes of your marks as text;
- the name your invitation is for;
- where you send it from: the desktop app, a browser or a phone, and the name of its system (Windows, Mac, Linux, Android, iPhone or iPad). If Otea cannot tell the system, a list lets you say it, or leave it;
- for a bug only, the technical details, which you can untick.

| Technical detail | What it is |
| --- | --- |
| Version | Otea's version |
| System | the system of the computer and its release, and from a phone whether it is Android or iOS |
| Window | desktop app, browser or phone, and the size of the window |
| Screen | the name of the view you were on, and whether an item was open, never which one |
| Errors | the last errors Otea had, at most 10, as its [error log](security.md#where-data-lives) keeps them |

Your Otea server on your computer sends it, to a small service of the author's that makes an issue in a private repository on GitHub. That service sees your IP address and your code. See [What leaves the machine](security.md#what-leaves-the-machine).

## What is never sent

The technical details hold no title or text of an item, no conversation, no file, no code, no folder and no user name. Nothing else is read or added.

What you write and what your pictures show is another matter: a capture of Otea shows the titles and words that were on screen. Look at it, and cover what you do not want to send.

Text and pictures that reach the repository stay in its history, even if the issue is later deleted. Ask the author if you need one removed.

## If it cannot be sent

Otea says so and keeps what you wrote. With no connection, or when the service refuses or fails, the comment stays on your computer and you press **Send** again when you like: nothing is sent by itself later. Sending the same comment again does not create a second one. When you press the button again, Otea says you have feedback you did not send, with **Continue it** and **Discard it**.

The kept comment needs a message: pictures with no words stay only while the page is open. The service takes a limited number of reports a day from each invitation and says when to try again. If a phone cannot reach your computer, what you wrote stays on that page.

## My reports and the notice

Once you have sent something, the window offers **My reports**: your own reports, each with its first line and how it stands: **Received**, **In progress** (with the version it is meant for, when there is one), **Done** (with the version, when it is known) or **Will not be done**. When the author wrote you an answer, such as why something will not be done, it stands under it. If they cannot be read, Otea shows how they stood the last time and says when.

When the version you run brings something you reported, Otea says **This version includes something you reported** on Your turn and on the assistant's view (after an update, as a notice elsewhere). It is said once for a version, and only for reports closed as done in that version or an earlier one. It is in no count or badge.

To know this, your Otea server reads your list from the service: when you open the window, the first time a version runs, and then at most every few hours. It never does it without an invitation, nor in CI.

## Removing the invitation

In **Preferences > Invitation**, press **Remove**. The code, your list of reports and a comment you had not sent are deleted from this computer, and the button goes. What you already sent stays where it was sent.

If the author revokes a code, Otea says your invitation no longer works and the button goes until you save a new one. A comment you had not sent is kept for a new invitation under the same name; one under another name deletes it.
