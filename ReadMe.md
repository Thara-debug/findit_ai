# FindIt AI — Smart Cross-Modal Lost & Found Platform

**FindIt AI** is a community and campus Lost & Found web application built for residential apartments, universities, schools, and workplaces. It uses **Gemini Multimodal Vision AI** and cross-modal matching to connect text-only lost reports with photos uploaded by finders—even when exact locations are unknown.

---

## Key Features

- **Cross-Modal AI Matching:** Matches **Text-to-Image**, **Image-to-Text**, **Image-to-Image**, and **Text-to-Text** reports by comparing item category, colors, printed graphics/characters, brand, and visible text.
- **Gemini 2.5 Flash Vision Integration:** Automatically analyzes uploaded photos of found items to extract object names, dominant colors, graphics, and text.
- **Multi-Organization Workspaces:** Anyone entering the same Apartment, University, or Office name automatically shares a private Lost & Found workspace, with 1-click switching across multiple spaces.
- **Flexible Notifications:** Users can choose to be alerted only on AI-matched items or on every newly reported found item in their space.
- **Privacy-First Handover & Verification:** Built-in handover messaging keeps phone numbers and emails private, paired with ownership proof verification and admin moderation tools.

---

## Tech Stack

- **Frontend:** React, Vite, Tailwind CSS, Lucide Icons
- **Backend:** Node.js, Express, CORS
- **AI Engine:** Google Gemini 2.5 Flash Multimodal Vision API (with local fallback matcher)

---

## Getting Started Locally

### 1. Start the Backend Server

```bash
cd backend
npm install
```

Create a `backend/.env` file with your Gemini API key:

```env
GEMINI_API_KEY=your_gemini_api_key_here
```

Start the server:

```bash
npm start
```

The API server runs at `http://localhost:4000`.

### 2. Start the Frontend App

Open a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` (or the port shown in your terminal) in your browser.