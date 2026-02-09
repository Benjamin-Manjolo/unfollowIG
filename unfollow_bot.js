const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

// ⚙️ Configuration
const CONFIG = {
  UNFOLLOW_LIST_FILE: path.join(__dirname, 'instagram_data', 'not_following_back.txt'),
  
  // Safety settings
  MAX_UNFOLLOWS_PER_SESSION: 50,
  DELAY_BETWEEN_UNFOLLOWS: 3000,
  RANDOM_DELAY_RANGE: 2000,
  WAIT_WHEN_NO_TARGETS: 60000,
  WAIT_BETWEEN_SESSIONS: 3600000,
  
  // Delay after login (in seconds)
  DELAY_AFTER_LOGIN: 60,
  
  // Your Instagram username
  YOUR_USERNAME: 'kurupt.designs', 
  
  // Browser settings
  HEADLESS: false,
  SLOW_MO: 100,
  
  // Brave browser path
  BRAVE_PATH: 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  
  // Auto-resume settings
  AUTO_RESUME: true,
  MAX_SESSIONS: 10,
};

function randomDelay(baseDelay, range) {
  return baseDelay + Math.random() * range;
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function countdown(seconds, message) {
  for (let i = seconds; i > 0; i--) {
    process.stdout.write(`\r${message} ${i} seconds...`);
    await sleep(1000);
  }
  console.log('\r' + ' '.repeat(60));
  console.log('✓ Starting automation!\n');
}

async function countdownLong(totalSeconds, message) {
  for (let i = totalSeconds; i > 0; i--) {
    const minutes = Math.floor(i / 60);
    const seconds = i % 60;
    process.stdout.write(`\r${message} ${minutes}m ${seconds}s...`);
    await sleep(1000);
  }
  console.log('\r' + ' '.repeat(80));
}

function loadUnfollowList() {
  if (!fs.existsSync(CONFIG.UNFOLLOW_LIST_FILE)) {
    console.error('Unfollow list not found! Run the finder script first.');
    process.exit(1);
  }
  const content = fs.readFileSync(CONFIG.UNFOLLOW_LIST_FILE, 'utf-8');
  return content.split('\n').filter(username => username.trim() !== '').map(u => u.toLowerCase());
}

async function loginToInstagram(page) {
  console.log('Navigating to Instagram...');
  await page.goto('https://www.instagram.com/');
  await sleep(3000);

  const isLoggedIn = await page.locator('svg[aria-label="Home"]').count() > 0;
  if (isLoggedIn) {
    console.log('✓ Already logged in!');
    return;
  }

  console.log('\n🔐 Please log in manually in the browser window.');
  console.log('Take your time - the script will detect when you\'re logged in.\n');
  
  let loggedIn = false;
  for (let i = 0; i < 150; i++) {
    await sleep(2000);
    loggedIn = await page.locator('svg[aria-label="Home"]').count() > 0;
    if (loggedIn) {
      console.log('✓ Login detected!');
      await sleep(2000);
      
      const notNowButtons = await page.$$('button:has-text("Not Now")');
      for (const btn of notNowButtons) {
        await btn.click().catch(() => {});
        await page.waitForTimeout(2000);
      }
      
      break;
    }
  }
  
  if (!loggedIn) {
    console.error('\n❌ Login timeout (5 minutes). Please try again.');
    process.exit(1);
  }
}

async function unfollowFromList(page, unfollowList, maxUnfollows) {
  console.log(`Navigating to your profile: ${CONFIG.YOUR_USERNAME}...`);
  
  // Navigate to profile page first
  await page.goto(`https://www.instagram.com/${CONFIG.YOUR_USERNAME}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  
  console.log('Looking for "following" link...');
  
  // Click on the "following" span/link
  let dialogOpened = false;
  
  // Method 1: Click the span with "following" text
  const followingClicked = await page.evaluate(() => {
    // Find all spans
    const allSpans = document.querySelectorAll('span');
    
    for (const span of allSpans) {
      const text = span.textContent?.trim().toLowerCase();
      // Look for text that contains "following" (like "2,494 following")
      if (text && text.includes('following') && !text.includes('followers')) {
        // Click the clickable parent (usually a link or button)
        let clickable = span;
        for (let i = 0; i < 5; i++) {
          clickable = clickable.parentElement;
          if (!clickable) break;
          
          const tag = clickable.tagName.toLowerCase();
          if (tag === 'a' || tag === 'button' || clickable.getAttribute('role') === 'link') {
            clickable.click();
            return true;
          }
        }
        
        // If no clickable parent found, try clicking the span itself
        span.click();
        return true;
      }
    }
    
    return false;
  });
  
  if (followingClicked) {
    console.log('✓ Clicked "following" link!');
    await page.waitForTimeout(3000);
    dialogOpened = true;
  } else {
    console.log('⚠️  Could not find "following" link, trying alternative method...');
    
    // Method 2: Try clicking by href pattern
    try {
      await page.click(`a[href="/${CONFIG.YOUR_USERNAME}/following/"]`);
      console.log('✓ Clicked "following" link (alternative method)!');
      await page.waitForTimeout(3000);
      dialogOpened = true;
    } catch (e) {
      console.log('⚠️  Alternative method failed');
    }
  }
  
  // Wait for dialog to appear
  let dialogFound = false;
  for (let i = 0; i < 3; i++) {
    try {
      await page.waitForSelector('div[role="dialog"]', { timeout: 5000 });
      dialogFound = true;
      break;
    } catch (e) {
      console.log(`Dialog not found, attempt ${i + 1}/3...`);
      await page.waitForTimeout(2000);
    }
  }
  
  if (!dialogFound) {
    throw new Error('Could not open following list dialog');
  }
  
  console.log('✓ Following list dialog opened!\n');
  
  const results = {
    success: 0,
    failed: 0,
  };
  
  let unfollowedSet = new Set();
  let scrollDirection = 'down';
  
  while (results.success < maxUnfollows) {
    // Re-query buttons fresh every time
    const possibleButtons = await page.$$('div[role="dialog"] [role="button"], div[role="dialog"] button');
    
    let unfollowedThisBatch = false;
    
    for (const button of possibleButtons) {
      if (results.success >= maxUnfollows) {
        console.log(`\n🎯 Reached target of ${maxUnfollows} unfollows!`);
        break;
      }
      
      try {
        const text = (await button.textContent({ timeout: 5000 })).trim().toLowerCase();
        
        // Only process "Following" buttons
        if (text !== 'following') continue;
        
        // Find the username associated with this button
        const username = await button.evaluate((btn) => {
          let parent = btn.parentElement;
          for (let i = 0; i < 10; i++) {
            if (!parent) break;
            const link = parent.querySelector('a[href*="/"]');
            if (link) {
              const href = link.getAttribute('href');
              return href.replace(/\//g, '').toLowerCase();
            }
            parent = parent.parentElement;
          }
          return null;
        });
        
        if (!username) continue;
        if (unfollowedSet.has(username)) continue;
        
        // Check if this user is in our unfollow list
        if (unfollowList.includes(username)) {
          console.log(`[${results.success + 1}/${maxUnfollows}] Found: ${username}`);
          
          try {
            // Click the Following button
            await button.click({ force: true });
            await page.waitForTimeout(2000);
            
            // Click "Unfollow" in the confirmation dialog
            const unfollowClicked = await page.evaluate(() => {
              const dialogs = document.querySelectorAll('div[role="dialog"]');
              const confirmDialog = dialogs[dialogs.length - 1];
              if (!confirmDialog) return false;
              
              const allElements = confirmDialog.querySelectorAll('*');
              for (const element of allElements) {
                const text = element.textContent?.trim().toLowerCase();
                if (text === 'unfollow') {
                  element.click();
                  return true;
                }
              }
              return false;
            });
            
            if (unfollowClicked) {
              results.success++;
              unfollowedSet.add(username);
              unfollowedThisBatch = true;
              console.log(`  ✓ Unfollowed! Total: ${results.success}/${maxUnfollows}`);
              await page.waitForTimeout(randomDelay(CONFIG.DELAY_BETWEEN_UNFOLLOWS, CONFIG.RANDOM_DELAY_RANGE));
            } else {
              console.log(`  ✗ Failed to click Unfollow`);
              results.failed++;
            }
            
          } catch (clickError) {
            console.log(`  ✗ Click failed: ${clickError.message}`);
            results.failed++;
          }
          
          console.log('');
        }
        
      } catch (error) {
        continue;
      }
    }
    
    // Break if target reached
    if (results.success >= maxUnfollows) {
      break;
    }
    
    // Scrolling logic (same as your follow bot)
    if (!unfollowedThisBatch) {
      console.log('No targets in current view – scrolling...');
      
      const scrollInfo = await page.evaluate(() => {
        const scrollArea = document.querySelector('div[role="dialog"] div[style*="overflow"]') ||
                           document.querySelector('div[role="dialog"]');
        if (scrollArea) {
          const atBottom = scrollArea.scrollTop + scrollArea.clientHeight >= scrollArea.scrollHeight - 10;
          const atTop = scrollArea.scrollTop <= 10;
          return { atBottom, atTop };
        }
        return { atBottom: false, atTop: false };
      });
      
      if (scrollInfo.atBottom && scrollDirection === 'down') scrollDirection = 'up';
      else if (scrollInfo.atTop && scrollDirection === 'up') scrollDirection = 'down';
    }
    
    // Scroll and check again
    let scrolled = false;
    while (!unfollowedThisBatch && !scrolled) {
      const scrollInfo = await page.evaluate((direction) => {
        const scrollArea = document.querySelector('div[role="dialog"] div[style*="overflow"]') ||
                           document.querySelector('div[role="dialog"]');
        if (scrollArea) {
          if (direction === 'down') scrollArea.scrollTop += 300;
          else scrollArea.scrollTop -= 300;
          const atBottom = scrollArea.scrollTop + scrollArea.clientHeight >= scrollArea.scrollHeight - 10;
          const atTop = scrollArea.scrollTop <= 10;
          return { atBottom, atTop, scrolled: true };
        }
        return { atBottom: false, atTop: false, scrolled: false };
      }, scrollDirection);
      
      await page.waitForTimeout(1000);
      
      // Check for targets after scrolling
      const possibleButtons = await page.$$('div[role="dialog"] [role="button"], div[role="dialog"] button');
      for (const button of possibleButtons) {
        if (results.success >= maxUnfollows) break;
        
        try {
          const text = (await button.textContent({ timeout: 5000 })).trim().toLowerCase();
          if (text !== 'following') continue;
          
          const username = await button.evaluate((btn) => {
            let parent = btn.parentElement;
            for (let i = 0; i < 10; i++) {
              if (!parent) break;
              const link = parent.querySelector('a[href*="/"]');
              if (link) {
                const href = link.getAttribute('href');
                return href.replace(/\//g, '').toLowerCase();
              }
              parent = parent.parentElement;
            }
            return null;
          });
          
          if (!username || unfollowedSet.has(username)) continue;
          
          if (unfollowList.includes(username)) {
            console.log(`[${results.success + 1}/${maxUnfollows}] Found: ${username}`);
            
            try {
              await button.click({ force: true });
              await page.waitForTimeout(2000);
              
              const unfollowClicked = await page.evaluate(() => {
                const dialogs = document.querySelectorAll('div[role="dialog"]');
                const confirmDialog = dialogs[dialogs.length - 1];
                if (!confirmDialog) return false;
                
                const allElements = confirmDialog.querySelectorAll('*');
                for (const element of allElements) {
                  const text = element.textContent?.trim().toLowerCase();
                  if (text === 'unfollow') {
                    element.click();
                    return true;
                  }
                }
                return false;
              });
              
              if (unfollowClicked) {
                results.success++;
                unfollowedSet.add(username);
                unfollowedThisBatch = true;
                console.log(`  ✓ Unfollowed! Total: ${results.success}/${maxUnfollows}`);
                await page.waitForTimeout(randomDelay(CONFIG.DELAY_BETWEEN_UNFOLLOWS, CONFIG.RANDOM_DELAY_RANGE));
              } else {
                results.failed++;
              }
              
            } catch (clickError) {
              console.log(`  ✗ Click failed: ${clickError.message}`);
              results.failed++;
            }
            
            console.log('');
          }
          
        } catch (error) {
          continue;
        }
      }
      
      if (scrollInfo.scrolled && ((scrollDirection === 'down' && scrollInfo.atBottom) || (scrollDirection === 'up' && scrollInfo.atTop))) {
        scrolled = true;
        if (scrollInfo.atBottom && scrollDirection === 'down') scrollDirection = 'up';
        else if (scrollInfo.atTop && scrollDirection === 'up') scrollDirection = 'down';
      }
    }
  }
  
  return results;
}

async function runSession(page, sessionNumber, totalUnfollowed) {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`SESSION ${sessionNumber}`);
  console.log(`Total unfollowed so far: ${totalUnfollowed}`);
  console.log(`${'='.repeat(60)}\n`);
  
  const unfollowList = loadUnfollowList();
  console.log(`📋 Loaded ${unfollowList.length} users remaining to unfollow`);
  
  if (unfollowList.length === 0) {
    console.log('✅ All users have been unfollowed!');
    return { success: 0, failed: 0, allDone: true };
  }
  
  console.log(`⚙️  Will unfollow maximum ${CONFIG.MAX_UNFOLLOWS_PER_SESSION} users this session\n`);
  
  if (sessionNumber === 1) {
    console.log(`⏱️  Waiting ${CONFIG.DELAY_AFTER_LOGIN} seconds before starting automation...`);
    console.log('💡 You can browse around or check your account during this time.\n');
    await countdown(CONFIG.DELAY_AFTER_LOGIN, '⏱️  Automation starts in');
  }
  
  console.log('🔄 Starting unfollow process...\n');
  
  const results = await unfollowFromList(page, unfollowList, CONFIG.MAX_UNFOLLOWS_PER_SESSION);
  
  return results;
}

async function main() {
  console.log('🤖 Instagram Unfollow Bot Starting...\n');
  console.log(`⚙️  Auto-resume: ${CONFIG.AUTO_RESUME ? 'ENABLED' : 'DISABLED'}`);
  console.log(`⚙️  Max sessions: ${CONFIG.MAX_SESSIONS}`);
  console.log(`⚙️  Wait between sessions: ${CONFIG.WAIT_BETWEEN_SESSIONS / 60000} minutes\n`);
  
  if (CONFIG.YOUR_USERNAME === 'your_instagram_username') {
    console.error('❌ Please set YOUR_USERNAME in the CONFIG section!');
    process.exit(1);
  }
  
  if (!fs.existsSync(CONFIG.BRAVE_PATH)) {
    console.error(`❌ Brave browser not found at: ${CONFIG.BRAVE_PATH}`);
    console.log('Please update the BRAVE_PATH in the CONFIG section.');
    process.exit(1);
  }
  
  console.log('Launching Brave browser...\n');
  const browser = await chromium.launch({
    headless: CONFIG.HEADLESS,
    slowMo: CONFIG.SLOW_MO,
    executablePath: CONFIG.BRAVE_PATH,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });
  
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  });
  
  const page = await context.newPage();
  
  let totalUnfollowed = 0;
  let sessionNumber = 0;
  let allDone = false;
  
  try {
    await loginToInstagram(page);
    
    while (sessionNumber < CONFIG.MAX_SESSIONS && !allDone) {
      sessionNumber++;
      
      const results = await runSession(page, sessionNumber, totalUnfollowed);
      
      totalUnfollowed += results.success;
      
      if (results.allDone) {
        allDone = true;
        console.log('\n🎉 All users unfollowed! No more work to do.');
        break;
      }
      
      console.log(`\n${'='.repeat(60)}`);
      console.log(`SESSION ${sessionNumber} COMPLETE`);
      console.log(`${'='.repeat(60)}`);
      console.log(`Successfully unfollowed this session: ${results.success}`);
      console.log(`Failed this session: ${results.failed}`);
      console.log(`Total unfollowed across all sessions: ${totalUnfollowed}`);
      console.log(`${'='.repeat(60)}\n`);
      
      if (!CONFIG.AUTO_RESUME || sessionNumber >= CONFIG.MAX_SESSIONS) {
        console.log('Auto-resume disabled or max sessions reached. Stopping.');
        break;
      }
      
      const waitMinutes = CONFIG.WAIT_BETWEEN_SESSIONS / 60000;
      console.log(`\n⏸️  Waiting ${waitMinutes} minutes before starting next session...`);
      console.log(`💤 Session ${sessionNumber + 1} will start automatically.\n`);
      console.log(`Current time: ${new Date().toLocaleTimeString()}`);
      console.log(`Next session at: ${new Date(Date.now() + CONFIG.WAIT_BETWEEN_SESSIONS).toLocaleTimeString()}\n`);
      
      await countdownLong(CONFIG.WAIT_BETWEEN_SESSIONS / 1000, '⏱️  Next session starts in');
      
      console.log('\n✓ Wait complete! Starting next session...\n');
    }
    
    console.log(`\n${'='.repeat(60)}`);
    console.log('ALL SESSIONS COMPLETE');
    console.log(`${'='.repeat(60)}`);
    console.log(`Total sessions run: ${sessionNumber}`);
    console.log(`Total unfollowed: ${totalUnfollowed}`);
    console.log(`${'='.repeat(60)}\n`);
    
    console.log('Closing browser in 10 seconds...');
    await sleep(10000);
    
  } catch (error) {
    console.error('\n❌ Fatal error:', error);
    await sleep(10000);
  } finally {
    await browser.close();
    console.log('Browser closed. Goodbye! 👋');
  }
}

main().catch(console.error);