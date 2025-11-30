# Gmail SMTP Connection Timeout - Troubleshooting Guide

## 🔴 Issue: "Connection timeout" on Render

Your logs show: `Email transporter warning: Connection timeout`

This means the app cannot connect to `smtp.gmail.com` on port 587 from Render's servers.

## ✅ Solution Steps

### 1. **Verify Your App Password** (CRITICAL)

Gmail requires an "App Password", NOT your regular password.

1. Go to: https://myaccount.google.com/apppasswords
2. Select "Mail" and "Windows Computer"
3. Copy the 16-character password
4. Update `EMAIL_PASSWORD` in Render environment variables with THIS password
5. **Do NOT use your regular Gmail password**

### 2. **Check Environment Variables in Render**

1. Go to your Render Dashboard
2. Select your service
3. Go to **Environment** tab
4. Verify these exist:
   ```
   EMAIL_USER=omgeesbakerysupplies@gmail.com
   EMAIL_PASSWORD=<your-16-char-app-password>
   NODE_ENV=production
   ```

### 3. **Enable 2-Factor Authentication** (If not already enabled)

If you get `CONNECTION_TIMEOUT`:
1. Go to: https://myaccount.google.com/security
2. Find "2-Step Verification"
3. If it says "Off", turn it ON
4. Then create an App Password (see step 1)

### 4. **Check Gmail Security Settings**

1. Go to: https://myaccount.google.com/security
2. Scroll to "Less secure app access"
3. Turn it ON (even though you're using App Password, some accounts need this)

### 5. **Update Code & Deploy**

The code has been updated with:
- ✅ **5 retry attempts** with exponential backoff (2s, 4s, 8s, 16s, 32s)
- ✅ **Longer timeouts** (30 seconds instead of 15)
- ✅ **Better error messages** showing what went wrong
- ✅ **Smarter retry logic** that only retries on network errors

Deploy the changes:
```bash
cd Backend
npm install
git add .
git commit -m "Improve: Add robust email retry logic for Render"
git push origin main
```

## 🔍 Testing

### Test Locally First
```bash
cd Backend
npm install
npm run dev
```

Then in another terminal:
```bash
curl -X POST http://localhost:5000/send-verification-code \
  -H "Content-Type: application/json" \
  -d '{"email":"test@gmail.com"}'
```

### Check Render Logs

After deploying, go to Render Dashboard → Your Service → Logs

Look for:
- ✅ `✅ Email transporter ready - Gmail connected` = SUCCESS
- ❌ `⚠️ Email transporter warning:` = Problem

If you still see timeout, look for:
- `📨 Sending email (attempt 1/5)...` - Shows it's retrying
- `⏳ Retrying in Xms...` - Shows exponential backoff working

## 🆘 Common Issues & Fixes

| Error | Cause | Fix |
|-------|-------|-----|
| `Connection timeout` | Can't reach Gmail servers | See steps 1-4 above |
| `535 Authentication failed` | Wrong password | Use App Password (16 chars), not regular password |
| `Invalid login` | Wrong email | Verify EMAIL_USER is correct in Render |
| `ENOTFOUND` | DNS/network issue | This is Render's network - should auto-retry |
| `535 5.7.8 Username and password not accepted` | App Password not enabled | Enable 2FA and create App Password |

## 🚀 If Still Not Working

1. **Verify credentials locally first:**
   ```bash
   # Create test.js
   const nodemailer = require('nodemailer');
   
   const transporter = nodemailer.createTransport({
     host: 'smtp.gmail.com',
     port: 587,
     secure: false,
     auth: {
       user: 'your-email@gmail.com',
       pass: 'your-16-char-app-password'
     }
   });
   
   transporter.verify((error, success) => {
     if (error) {
       console.log('ERROR:', error.message);
     } else {
       console.log('SUCCESS - Ready to send!');
     }
   });
   ```
   
   Run: `node test.js`

2. **Check Render's outgoing network:**
   - Render may have firewall rules
   - Try different email service (SendGrid, Resend, etc.)

3. **Use a different provider:**
   If Gmail continues to fail, switch to:
   - **SendGrid**: Reliable, free tier available
   - **Resend**: Modern, easy setup
   - **AWS SES**: Powerful, might be overkill

## 📊 Retry Logic Now in Place

When email fails, the app will:
1. **Wait 2 seconds** → Retry (attempt 2)
2. **Wait 4 seconds** → Retry (attempt 3)
3. **Wait 8 seconds** → Retry (attempt 4)
4. **Wait 16 seconds** → Retry (attempt 5)
5. **After 5 attempts** → Fail with clear error message

Total time: ~62 seconds for full retry cycle

## ✅ Success Indicators

When working correctly, you should see in Render logs:
```
✅ Email transporter ready - Gmail connected
📨 Sending email (attempt 1/5)...
✅ Email sent successfully to: customer@email.com
✅ Verification code sent to: customer@email.com
```

## 📝 Changes Made to Code

1. **Increased timeouts**: 15s → 30s for Render's slower connections
2. **Reduced concurrent connections**: 5 → 3 (more stable)
3. **Added retry helper function**: `sendEmailWithRetry()`
4. **Better error codes**: Detects ENOTFOUND, ESOCKET, etc.
5. **Exponential backoff**: 2s, 4s, 8s, 16s, 32s delays
6. **Improved logging**: Shows which attempt and reason for retry

---

**Last Updated**: November 29, 2025  
**Status**: Code updated with retry logic - awaiting environment variable verification
