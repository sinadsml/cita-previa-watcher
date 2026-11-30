# Cita Previa Watcher

> [!CAUTION]
> **PERSONAL USE ONLY. COMMERCIAL USE IS PROHIBITED.**
>
> Without prior written permission, you may not:
>
> - use this software for a business or any commercial purpose
> - sell or rent it, or charge for access to it
> - offer paid appointment searches or bookings, or sell appointments
> - redistribute it or include it in a commercial product or service
>
> **Unauthorised commercial use, sale or distribution will be subject to legal action.** Read the full [license](LICENSE).

A Chrome extension that checks for Spanish immigration appointments (cita previa de extranjería) in your own browser and alerts you when one may be available.

It does not solve captchas, choose a time slot or confirm an appointment. You do those steps yourself.

This is an unofficial project. It is not affiliated with or endorsed by the Spanish government, the Policía Nacional or Cl@ve.

<p>
  <img src="docs/popup.png" width="300" alt="The popup showing the current person, the last check and the sign-in options">
  <img src="docs/alert.png" width="300" alt="The popup alert shown when an appointment may be available">
</p>

![The page for managing people and settings](docs/people.png)

## Features

- Manage several people and put them in order. The extension looks for one person at a time.
- Choose between two appointment types:
  - Fingerprints (`POLICÍA-TOMA DE HUELLAS`)
  - Cards authorised by the DGGM (`POLICÍA-EXPEDICIÓN DE TARJETAS CUYA AUTORIZACIÓN RESUELVE LA DIRECCIÓN GENERAL DE GESTIÓN MIGRATORIA`)
- Sign in without a certificate, or with a digital certificate through Cl@ve. In Madrid, Cl@ve is only offered for the fingerprint appointment.
- Get a Chrome notification, a spoken alert and, optionally, a phone alert through [ntfy](https://ntfy.sh).

## Install

1. Download this repository and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Select **Load unpacked** and choose the `extension` folder.
4. Pin Cita Previa Watcher to the toolbar.

Chrome 120 or later is required.

## Use

1. Open the extension, select **Add a person** and enter their details exactly as they appear on their documents.
2. Choose the appointment type and how to sign in, then select **Start watching**.
3. Keep Chrome open and the computer awake. Checks run in a pinned tab.
4. When you get an alert, continue in that tab. Solve any captcha, choose a time and enter the confirmation code.
5. In the popup, select **Booked** to move to the next person, or **Not booked, keep watching**.

While the extension is running, do not use the appointment site in another tab of the same Chrome profile. The tabs share a session, so one can make the other expire. For the same reason, run only one appointment checker at a time.

An alert means that the site showed something other than its usual "no appointments" message, or that a captcha needs solving. It does not guarantee that a slot is available.

## Using a certificate

Install your certificate in your operating system first, then choose **Cl@ve certificate** in the popup. Chrome may ask which certificate to use. A check fails if that prompt is not answered within four minutes.

Only use your own certificate, or one whose owner has authorised you to act for them. The extension cannot read your certificate, its private key or its password.

### Choose the certificate automatically on Windows

This is optional. With this Chrome policy, every `clave.gob.es` site that asks for a certificate receives the selected one without asking you first. Do not use it on a shared computer.

1. Open `certmgr.msc` and go to **Personal > Certificates**. Copy the exact name in the **Issued To** column. If an expired certificate has the same name, Chrome may choose that one instead.
2. Open PowerShell as an administrator, signed in to the same Windows account that you use for Chrome, and run:

   ```powershell
   $key = "HKCU:\Software\Policies\Google\Chrome\AutoSelectCertificateForUrls"
   if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
   Get-ItemProperty -Path $key
   ```

3. Replace `CERTIFICATE NAME` below and run the command. If the previous output already lists a value named `1`, use the next unused number instead.

   ```powershell
   Set-ItemProperty -Path $key -Name "1" -Value '{"pattern":"https://[*.]clave.gob.es","filter":{"SUBJECT":{"CN":"CERTIFICATE NAME"}}}'
   ```

4. Restart Chrome and check that `AutoSelectCertificateForUrls` appears in `chrome://policy`.

To undo this, remove the value you added, using the same number, and restart Chrome:

```powershell
Remove-ItemProperty -Path "HKCU:\Software\Policies\Google\Chrome\AutoSelectCertificateForUrls" -Name "1"
```

## Privacy

- People's details are stored unencrypted in `chrome.storage.local`, in your Chrome profile. They are not synced. Anyone with access to that profile may be able to read them.
- The extension enters these details only on `icp.administracionelectronica.gob.es`.
- There is no analytics, and no server run by this project.
- Phone alerts are off by default. If you turn them on, a generic message without personal details is sent to ntfy.sh. Topics are public to anyone who knows the name, so choose a long, random one.
- **Delete all data** removes everything the extension has saved.

Never include a NIE, name, certificate or unredacted screenshot in a GitHub issue.

## Responsible use

- Scheduled checks are at least five minutes apart. Retries after an expired session and checks you start yourself can be closer together, but never less than two minutes apart.
- The extension waits longer when the site refuses a check, and stops after three refusals without a successful check in between.
- It does not disguise the browser or bypass security checks.
- Use it only for yourself, or to help family members or friends who have asked you, without payment or any other benefit.
- You are responsible for following the site's terms and the law.

## Limitations

- Only Madrid has been tested. Other provinces may use different pages or procedure names.
- Version 1.0.1 was confirmed on the live site in November 2026 for fingerprint appointments in Madrid with Cl@ve, up to the "no appointments" result. Checks without a certificate and DGGM appointments have only been tested in this version against a local copy of the site.
- The pages shown when a slot is available have not been seen on the live site. The phone and email fields there may not be filled in, so check every detail.
- The site can change at any time and break the extension.

## Tests

The tests load the extension in Chromium and redirect the appointment and Cl@ve sites to a local server. All other hosts are blocked, so the test pages cannot reach the real sites.

```sh
pip install playwright cryptography
python -m playwright install chromium
python tests/e2e.py
```

Python 3.12 or later is required.

## License

Copyright (c) 2026 sinadsml. All rights reserved.

The source code is public, but this is not open-source software. It is available only for personal, non-commercial use under the [Cita Previa Watcher Personal Use License](LICENSE). Any other use needs prior written permission from the copyright holder.
