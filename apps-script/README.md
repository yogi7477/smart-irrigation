# Google Drive Uploader (Apps Script)

This small Google Apps Script uploads the Smart Irrigation project files to a new folder in your Google Drive. It is only for storing the source files in Drive. The Smart Irrigation app itself still runs locally on your computer.

Files in this folder:

| File | Purpose |
| --- | --- |
| `Code.gs` | Server-side Apps Script. Receives the ZIP, unzips it, creates folders and files in Google Drive. |
| `Index.html` | Upload page with a file picker and a Drive link after upload. |
| `appsscript.json` | Project manifest: V8 runtime, Drive permission, web app deployment settings. |
| `smart-irrigation-upload.zip` | Clean ZIP of this project, ready to upload. |
| `make_upload_zip.py` | Rebuilds the ZIP from the project source when you change files. |

## What the script does

- Creates a **new** folder named `smart-irrigation-upload-YYYYMMDD-HHmmss` in your Google Drive. It does not overwrite or delete anything.
- Restores the folder structure inside that folder (`backend/`, `frontend/`, `firmware/`, `docs/`, and so on).
- Skips `.env`, `.DS_Store`, `Thumbs.db`, and `__MACOSX` entries for safety.
- Uses the Drive permission of the Google account that deploys the script.

## Option 1 — Use the web app (recommended)

1. Open [Google Apps Script](https://script.google.com) and click **New project**.
2. Rename the project, for example `Smart Irrigation Drive Uploader`.
3. Open `Code.gs`, select everything, and paste the contents of this folder's `Code.gs`.
4. Click **+** next to **Files** → **HTML**. Name it exactly `Index` (Apps Script adds `.html`) and paste the contents of `Index.html`.
5. In **Project Settings**, turn on **Show "appsscript.json" manifest file in editor**. Open the `appsscript.json` tab and replace its contents with this folder's `appsscript.json`. Save with `Ctrl+S`.
6. Click **Deploy** → **New deployment**. Click the gear icon and choose **Web app**.
   - **Description:** any text, for example `Drive uploader`.
   - **Execute as:** `Me`.
   - **Who has access:** `Only myself`.
7. Click **Deploy**. If Google asks for authorization, choose your account, click **Advanced** → **Go to Smart Irrigation Drive Uploader (unsafe)** → **Allow**. The warning appears because it is your own unpublished script. The script needs the Drive permission to create folders and files.
8. Copy the **Web app URL** and open it in your browser.
9. Click **Choose the project ZIP** and select `apps-script/smart-irrigation-upload.zip` from this project.
10. Click **Upload to Google Drive**. When it finishes, click **Open folder in Google Drive**.
11. To upload changed files later, rebuild the ZIP with the command below, then open the same web app URL and upload the new ZIP. Every upload makes a new Drive folder.

## Option 2 — Run from the Apps Script editor (no web app)

Use this if you do not want to deploy a web app.

1. Upload `apps-script/smart-irrigation-upload.zip` to Google Drive.
2. Open the uploaded file in Drive and copy its file ID from the browser URL:
   `https://drive.google.com/file/d/<FILE_ID>/view`
3. In the Apps Script project, paste `Code.gs` and set:
   ```javascript
   const ZIP_FILE_ID = '<paste file ID here>';
   ```
4. Click **Save**, choose the function `uploadProjectZipFromEditor` from the function list, and click **Run**.
5. Authorize the script when asked. Open **Execution log** to see the new Drive folder link.

You also need the manifest `appsscript.json` for this option. The time zone in the manifest is `Etc/UTC`; you can change it to your local time zone in Project Settings.

## Rebuild the ZIP after edits

From the project root:

```powershell
.venv\Scripts\python.exe apps-script\make_upload_zip.py
```

The ZIP excludes `.venv`, `.pio-venv`, `.tools`, `node_modules`, `frontend/dist`, `backups`, `.pio` build output, caches, local SQLite databases, `.env`, and other ZIP files. It includes the source, docs, scripts, tests, and these Apps Script files.

## Limits and notes

- The upload page rejects ZIP files larger than 45 MB. The project ZIP is far smaller than that because it contains source files only.
- Apps Script web apps run on Google servers. This uploader cannot read the files on your PC until you choose the ZIP in the browser.
- Run time is limited to about 6 minutes per call. Uploading this project takes a few seconds.
- The script needs only Drive access. It does not read your email, contacts, or other Google services.
- If the Drive folder link does not open, make sure you are signed in to the same Google account that deployed the script.
- The project itself does not need Apps Script to run. Keep using `scripts\run_app.ps1` on your computer for the dashboard and ESP32 connection.
