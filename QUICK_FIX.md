# Quick Fix Checklist - Gmail SMTP on Render

## ⚡ Do This RIGHT NOW

### Step 1: Get App Password (2 minutes)
```
1. Open: https://myaccount.google.com/apppasswords
2. Select "Mail" + "Windows Computer"
3. Copy the 16-character password
```

### Step 2: Update Render Environment
```
1. Go to Render Dashboard
2. Find your service
3. Click "Environment"
4. Update EMAIL_PASSWORD with the 16-char password from Step 1
5. Click "Save"
```

### Step 3: Redeploy
```bash
cd Backend
git add .
git commit -m "Update: Email retry logic for Render"
git push origin main
# Render auto-redeploys
```

### Step 4: Test
Check Render logs - look for:
```
✅ Email transporter ready - Gmail connected
```

---

## 🔧 If Still Having Issues

Try this checklist:

- [ ] App Password is 16 characters (NOT your regular Gmail password)
- [ ] 2-Factor Authentication is ENABLED: https://myaccount.google.com/security
- [ ] "Less secure app access" is TURNED ON: https://myaccount.google.com/security
- [ ] EMAIL_USER = `omgeesbakerysupplies@gmail.com` (exact)
- [ ] EMAIL_PASSWORD = Your 16-char app password
- [ ] NODE_ENV = `production`
- [ ] You ran `npm install` in Backend folder
- [ ] You committed and pushed the latest code

---

## 📱 Email Test Command

After deploying, run this to test:

```bash
curl -X POST https://your-service-name.onrender.com/send-verification-code \
  -H "Content-Type: application/json" \
  -d '{"email":"test@gmail.com"}'
```

Expected response:
```json
{
  "success": true,
  "message": "Verification code sent successfully"
}
```

---

## 🚨 Last Resort - Use Different Email Service

If Gmail continues to timeout, switch to **SendGrid** (free, reliable):

1. Create account: https://sendgrid.com
2. Create API key
3. Update code to use SendGrid instead of Gmail
4. Update environment variables

---

**Need Help?** Check the logs in Render Dashboard → Your Service → Logs
