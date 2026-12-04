# OmniNexus

| Project | Folder | What it is |
|---|---|---|
| **FixNexus AI** by Team VoxNexus | [`VoxNexus/`](VoxNexus/) | Gemini Live voice + camera repair assistant for 120+ brands, with a support console, a database-grounded Gemini copilot and ticketing. Built for *Build with Gemini: Shape What's Next* (YourStory, Google Cloud and Hack2skill). |

Start here: [`VoxNexus/README.md`](VoxNexus/README.md)

The app ships as one container (`VoxNexus/Dockerfile`) for Google Cloud Run:

```bash
cd VoxNexus
gcloud run deploy fixnexus-ai --source . --region asia-south1 --allow-unauthenticated \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest
```

No API keys are stored in this repository. Copy `VoxNexus/.env.example` to `VoxNexus/.env` and add your own Gemini key to run it locally.

Copyright (c) 2026 Satyam Gupta (Team VoxNexus). All rights reserved. See [`VoxNexus/LICENSE`](VoxNexus/LICENSE).
