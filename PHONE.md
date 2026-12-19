# Use LogicSim on your iPhone

You will end up with a website, a home-screen icon, and the same boards on your Mac and your phone. Do the steps in order. Stop and check the “You should see” line before going on.

Your current Mac boards stay in this browser the whole time. Nothing is deleted unless you press Delete on a saved copy and confirm it.

## 1. Create the free cloud account

1. On your Mac, open https://supabase.com and choose Start your project.
2. Sign up with GitHub, or with your email. This is the account that holds the database. It is not the LogicSim sign-in yet.
3. Choose New project.
4. Name it `logicsim`. Pick a database password and save it in your password manager. Pick a region close to you. Choose the Free plan. Wait until the project says it is ready. This can take a minute.
5. In the left sidebar, open Authentication, then Sign In / Providers, then Email.
6. Turn **off** “Confirm email”. This lets you create the LogicSim account without waiting for a mail link. Then choose Save.

You should see the Email provider with Confirm email off.

## 2. Create the tables

1. In the left sidebar, open SQL Editor.
2. Choose New query.
3. Open the file `supabase/setup.sql` in the LogicSim folder. Select all of it, copy it, and paste it into the query box.
4. Press Run.

You should see “Success. No rows returned.” Running it a second time is safe.

## 3. Copy the two keys

1. Open Project Settings (the gear), then Data API. On older screens this is Settings, then API.
2. Copy the Project URL. It looks like `https://abcdefgh.supabase.co`.
3. Copy the **anon public** key. It is a long text starting with `eyJ`.
4. Do not copy the service_role key. That key can ignore the safety rules.

## 4. Tell Supabase which websites may sign in

1. Open Authentication, then URL Configuration.
2. Set Site URL to `https://jonah3065.github.io/logicsim/`.
3. Add these Redirect URLs, one at a time:
   - `http://127.0.0.1:5173/`
   - `https://jonah3065.github.io/logicsim/`
4. Save.

## 5. Sign in on your Mac and upload your boards

1. LogicSim should already be open at http://127.0.0.1:5173/. If it is not, in Terminal run:

```bash
cd ~/Desktop/GrokProjects/logicsim
npm run dev
```

2. Choose Cloud in the toolbar.
3. Paste the Project URL and the anon public key. Choose Save cloud project.
4. Type an email and a password you will remember. Choose Create account.
5. Wait until the status says your boards and chips are saved to the cloud.

You should see that sentence. Your Mac board does not change. This is the upload of the work already saved in this browser.

Use the same email and password on the phone in step 7.

## 6. Put the website on GitHub Pages

The site address will be https://jonah3065.github.io/logicsim/

1. Open https://github.com and sign in as Jonah3065. Create the account first if you need to, with that exact username.
2. Choose the + menu, then New repository.
3. Name it `logicsim`. Leave it Public. Do not add a README, a gitignore, or a license. Create the repository.
4. Open the new repository, then Settings, then Pages.
5. Under Build and deployment, set Source to GitHub Actions. Save if it asks.
6. Open Settings, then Secrets and variables, then Actions.
7. Choose New repository secret. Name it `VITE_SUPABASE_URL`. Paste the Project URL. Add secret.
8. Choose New repository secret again. Name it `VITE_SUPABASE_ANON_KEY`. Paste the anon public key. Add secret.
9. On your Mac, open Terminal and run these commands. They publish the LogicSim folder. They do not upload your boards. The boards are in Supabase.

```bash
cd ~/Desktop/GrokProjects/logicsim
git init
git add .
git commit -m "Publish LogicSim for iPhone"
git branch -M main
git remote add origin https://github.com/Jonah3065/logicsim.git
git push -u origin main
```

10. GitHub will ask you to sign in. Approve it.
11. Open https://github.com/Jonah3065/logicsim/actions . Wait until the Deploy LogicSim workflow is green. The first run can take a few minutes.
12. If GitHub shows a button to enable Actions on the repository, press it, then re-run the workflow.

You should see a green check, and https://jonah3065.github.io/logicsim/ should open LogicSim. The first load needs the internet. After that it works offline, including from the home screen.

## 7. Add it to the iPhone home screen

1. On the iPhone, open Safari. Do not use Chrome for this step. Chrome on iPhone cannot add a proper home-screen app.
2. Go to https://jonah3065.github.io/logicsim/
3. Tap the Share button (the square with the arrow).
4. Scroll down and tap Add to Home Screen.
5. Name it LogicSim and tap Add.
6. Open LogicSim from the home screen. It should fill the screen with no Safari bar.
7. Tap Cloud. If it asks for the Project URL and anon key, paste the same two values from step 3. If the GitHub secrets were set, this box may already be skipped.
8. Sign in with the same email and password as the Mac.
9. Your Mac boards and chips should appear. If the phone only had the demo, it loads the cloud board and does not ask. If you already built something on the phone, LogicSim keeps both and asks which one to use.

To check offline: open the home-screen app once while online, turn on Airplane Mode, and open it again. The app should still appear. New cloud saves wait until you are online again.

## 8. How the two devices stay together

- An edit on one device shows up on the other within a few seconds while both are online and signed in.
- Looking inside a chip on one device does not pull the other device into that chip.
- A game you are playing follows the device you are touching. The idle device receives that screen. An idle Mac does not write its clock noise over the phone.
- If both devices change the wiring, LogicSim saves both copies and pauses sync. Choose “Use this device’s board everywhere” or “Use the other board here”. The one you do not pick stays under Cloud, Saved copies.
- Open asks before it replaces the board you are looking at, and it saves that board as a copy first.
- Delete on a saved copy asks first. It does not delete the board you have open.
- Export and Import are still in the toolbar on the Mac, and in Menu on the phone.

## Phone controls

- Drag a gate or chip to move it. Drag empty space with one finger to move the board. Pinch with two fingers to zoom.
- Tap a part to select it. Tap a switch to flip it.
- Tap a pin, then another pin, to wire them.
- Hold your finger on a part or a wire, then tap Delete.
- Parts and Inspector open from the toolbar. The rest of the buttons are in Menu.
- Keyboard Key parts, such as the paddle’s Up and Down, get big buttons at the bottom of the board.
