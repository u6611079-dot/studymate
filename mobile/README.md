# StudyMate mobile

The React Native app runs in Expo Go and uses the shared StudyMate Supabase project.

## Try the app

1. Install Node.js 24 and open a terminal in this repository.
2. Run these commands to switch to the mobile branch and install the app’s dependencies.

   ```sh
   git fetch origin
   git switch nay/android-frontend
   cd mobile
   npm ci
   cp .env.example .env.local
   ```

3. Open `mobile/.env.local`. Fill in the shared Supabase project URL and publishable key, using the same values as the web app. The sample file shows the variable names Expo expects.
4. In the same terminal, run `npm start` and leave it running. To use Android Studio, start an emulator in Device Manager and press `a` in the terminal. To use a phone, install a [matching Expo Go version](https://expo.dev/go), connect to the same Wi-Fi as your computer, and scan the terminal QR code. On a physical iPhone, follow [Expo’s sign-in steps](https://docs.expo.dev/get-started/start-developing/) with your own Expo account on both your phone and your computer.

For a quick check, sign in with your own test account, add a subject and a future exam, set your free study time, and open Schedule. Add a topic to try a practice quiz and review the result.
