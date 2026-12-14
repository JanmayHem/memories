# Privacy: how Memories uses your photos and your face

This page is short and plain on purpose. Please read it before you accept an
invitation.

## Who runs this

One person (the admin, Janmay) runs Memories for family and friends. It is not
a company and it does not sell anything. There are no ads and no tracking.

## Where the photos are

- **Server:** a virtual machine that we rent from Oracle Cloud (Hyderabad or
  Mumbai region, India). Only the admin can sign in to the server.
- **Backup copy:** an encrypted backup at Hetzner (Germany), and an encrypted
  copy on a hard disk at the admin's home. The backup password is not stored
  with the backup, so Hetzner cannot read the photos.
- No photo goes to Google, Apple, Facebook or an AI company. The face and
  search models run on our own server.

## What we keep about you

- Your name and your Gmail address (from `people.yaml`), so you can sign in.
- Which albums you can open.
- Google tells us only that you signed in with that address. We do not get your
  Google password, contacts or other data.

## Who sees what

- You see **all photos in each album that you are in**. Everyone else in that
  album sees the same photos.
- You do not see albums that you are not in.
- The admin can see all albums, because the admin runs the server.

## Faces

- The server finds faces in photos and groups the same face together. This
  happens on our server only.
- A face group gets **your name only if you say yes** ("face opt-in"). Until
  then, your face is in an unnamed group that only the admin can see in the
  admin tools.
- If you say yes, people in your albums can filter those albums by your face,
  and you get a "You" album with the photos of you (later phase).
- A face match **never gives anyone access** to a photo. It only sorts photos
  that a person can already see.

## You can always say no

Send a message to the admin to:

- Remove your name from your face group (stop face opt-in).
- Remove a photo of you from an album.
- Remove your account. Your Gmail address is then removed from `people.yaml`
  and from the server.

Photos are removed from the backup copies within about 12 months, because old
backups are kept for that long in case of a disaster.

## Questions

Ask the admin. If this page changes, we tell everyone in the group chat.
