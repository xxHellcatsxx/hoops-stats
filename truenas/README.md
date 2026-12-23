# Install Hoops as a TrueNAS app

These steps are for **TrueNAS SCALE 25.04 (Fangtooth) and later**, where apps run on Docker. 24.10 (Electric Eel) works too, with one difference in step 2.

TrueNAS no longer lets you add your own app catalog, so a home-made app installs as a **Custom App**. You have two ways to do it, and both give you a normal app on the Apps screen that you can start, stop, edit, update and see logs for:

- **Install via YAML:** paste one file. Quickest.
- **Custom App form:** fill in fields one by one. Easier to change single settings later.

The app image is built and published by GitHub Actions every time `main` changes, at `ghcr.io/xxhellcatsxx/hoops-stats`. TrueNAS pulls it, so nothing is built on the NAS.

## 1. Make a dataset for the data

In **Datasets**, add a dataset such as `tank/apps/hoops` and a folder or child dataset `data` in it. Give the `apps` user (568) full control, either with the dataset's ACL editor or in **System > Shell**:

```sh
mkdir -p /mnt/tank/apps/hoops/data
chown -R 568:568 /mnt/tank/apps/hoops/data
```

The whole database is one file in that folder, so a periodic snapshot task on the dataset is your backup.

## 2. Let TrueNAS pull the image

The repo is private, so the image is private too. Pick one:

- **Sign TrueNAS in to GitHub's registry (25.04 and later).** On GitHub, make a personal access token (classic) with only the `read:packages` scope. On TrueNAS, open **Apps > Configuration > Sign-in to a Docker registry > Add Registry**, choose **Other Registry**, and enter `https://ghcr.io`, your GitHub username and the token.
- **Make the image public.** On GitHub, open your profile's **Packages**, then **hoops-stats > Package settings > Change visibility > Public**. The code stays private, but anyone could download the built app. On 24.10 this is the simplest way.

## 3a. Install via YAML

1. **Apps > Discover Apps**, then the ⋮ menu, then **Install via YAML**.
2. Name: `hoops-stats`.
3. Paste [`hoops-stats.yaml`](hoops-stats.yaml) after changing the three lines marked `CHANGE`: your admin username, a long admin password, and your dataset path.
4. **Save.** The app shows on **Apps > Installed** and should reach **Running** in about a minute.

## 3b. Or use the Custom App form

**Apps > Discover Apps > Custom App**, then:

| Section | Field | Value |
| --- | --- | --- |
| Application name | Name | `hoops-stats` |
| Image | Repository | `ghcr.io/xxhellcatsxx/hoops-stats` |
| | Tag | `latest` |
| | Pull policy | Always pull an image even if it's present on the host |
| Container | Environment variables | `ADMIN_USERNAME` = your login, `ADMIN_PASSWORD` = 10+ characters, `SEED_SAMPLE` = `true`, and optionally `PUBLIC_VIEW` = `false` to require a login just to look |
| | Restart policy | Unless stopped |
| Security context | Custom user | on, UID `568`, GID `568` |
| Network | Ports | host port `8080` → container port `8080`, TCP |
| Portal | Add | name `Web UI`, scheme `http`, port `8080` |
| Storage | Add | Host Path, host path `/mnt/tank/apps/hoops/data`, mount path `/data` |

Then **Install**.

## 4. First sign-in

Open `http://<truenas-ip>:8080` (or the **Web UI** button if you added a portal) and sign in with the admin login you set.

Then **Edit** the app and delete the `ADMIN_PASSWORD` line or variable. It's only used on the very first start, and you don't want it sitting in the app's settings. Change your password any time on the app's **Users** page.

The logs (⋮ > **Logs** on the app) say `Created admin user` on the first start. If the app keeps restarting with `No users yet`, the password was missing or shorter than 10 characters.

## Updating

Every push to `main` publishes a new `latest` image. To pick it up, open the app and choose **Update** if TrueNAS offers it, or **Stop** then **Start**: with the pull policy set to always, a start pulls the newest image. Your data stays in the dataset.

### Getting TrueNAS to show that an update is waiting

TrueNAS looks for newer images on its own and shows **Update available** when the registry has a newer `latest` than the one on the NAS. On TrueNAS 25.10 and earlier that check doesn't sign in to the registry, even when you've added the registry sign-in from step 2. That sign-in is used for downloading only. So while the image is private, the check is refused and TrueNAS never shows an update.

To have TrueNAS show updates, make the image public (step 2's second option): GitHub, your profile's **Packages**, **hoops-stats**, **Package settings**, **Change visibility**, **Public**. The code stays private. Anyone could download the built app, which holds no passwords or data: those live only in your dataset and the app's settings on TrueNAS.

To check right away instead of waiting for TrueNAS's next look, run this in **System > Shell**, then reload the Apps screen:

```sh
midclt call app.image.op.check_update
```

If you'd rather keep the image private, nothing changes except the notice: **Stop** then **Start** still pulls the newest version.

Every change has its own version, shown at the bottom of each Hoops page. If you'd rather update on purpose, set the image tag to a version (for example `1.1.0`) instead of `latest`, and change it in **Edit** to move to a newer one. The versions are listed under the repo's tags and in [CHANGELOG.md](../CHANGELOG.md).

## Who can see the stats

By default anyone who can open the site sees the stats pages without signing in, and only signed-in editors and admins can add or change things. To require a login just to look, add `PUBLIC_VIEW` = `false` to the environment (in the YAML or the form), then Stop and Start the app.

## Reaching it from outside

Same as the main README: use your UniFi VPN or Tailscale, or put it behind your HTTPS reverse proxy and set `COOKIE_SECURE` and `TRUST_PROXY` to `true`. Don't forward port 8080 on your router. If you use a reverse proxy and leave `PUBLIC_VIEW` on, anyone with the address can see the kids' stats.
