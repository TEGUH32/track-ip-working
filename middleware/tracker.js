const fs = require('fs');
const path = require('path');
const geoip = require('geoip-lite');
const useragent = require('express-useragent');

class Tracker {
    constructor() {
        this.victimsFile = 'data/victims.json';
        this.logsDir = 'data/logs';
        this.ensureDirectories();
    }
    
    ensureDirectories() {
        if (!fs.existsSync(this.logsDir)) {
            fs.mkdirSync(this.logsDir, { recursive: true });
        }
    }
    
    track(req) {
        const victimId = this.generateVictimId();
        const timestamp = new Date().toISOString();
        
        // Get IP address
        const ip = this.getClientIP(req);
        
        // Get location from IP
        const geo = geoip.lookup(ip) || {};
        
        // Get device info
        const deviceInfo = {
            userAgent: req.headers['user-agent'],
            browser: req.useragent?.browser,
            version: req.useragent?.version,
            os: req.useragent?.os,
            platform: req.useragent?.platform,
            isMobile: req.useragent?.isMobile,
            isTablet: req.useragent?.isTablet,
            isDesktop: req.useragent?.isDesktop,
            isBot: req.useragent?.isBot,
            source: req.useragent?.source
        };
        
        // Get referrer
        const referrer = req.headers.referer || req.headers.referrer || 'Direct';
        
        // Get accepted languages
        const languages = req.headers['accept-language'] || 'Unknown';
        
        // Create victim object
        const victim = {
            id: victimId,
            ip: ip,
            timestamp: timestamp,
            url: req.originalUrl,
            method: req.method,
            geo: {
                country: geo.country,
                region: geo.region,
                city: geo.city,
                ll: geo.ll, // latitude/longitude
                range: geo.range // IP range
            },
            device: deviceInfo,
            referrer: referrer,
            languages: languages,
            headers: this.sanitizeHeaders(req.headers)
        };
        
        // Save to database
        this.saveVictim(victim);
        
        // Log access
        this.logAccess(victim);
        
        // Send Telegram notification
        if (process.env.TELEGRAM_BOT_TOKEN) {
            this.sendTelegramAlert(victim);
        }
        
        return victimId;
    }
    
    generateVictimId() {
        return 'VICTIM_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9).toUpperCase();
    }
    
    getClientIP(req) {
        return req.headers['x-forwarded-for'] || 
               req.headers['x-real-ip'] || 
               req.connection.remoteAddress || 
               req.socket.remoteAddress ||
               req.connection.socket?.remoteAddress ||
               '0.0.0.0';
    }
    
    sanitizeHeaders(headers) {
        const sensitive = ['authorization', 'cookie', 'password', 'token', 'secret'];
        const sanitized = {};
        
        for (const [key, value] of Object.entries(headers)) {
            if (!sensitive.some(s => key.toLowerCase().includes(s))) {
                sanitized[key] = value;
            }
        }
        
        return sanitized;
    }
    
    saveVictim(victim) {
        try {
            let victims = [];
            
            if (fs.existsSync(this.victimsFile)) {
                const data = fs.readFileSync(this.victimsFile, 'utf8');
                if (data.trim()) {
                    victims = JSON.parse(data);
                }
            }
            
            victims.push(victim);
            fs.writeFileSync(this.victimsFile, JSON.stringify(victims, null, 2));
            
            console.log(`📝 Victim tracked: ${victim.id} from ${victim.geo.country || 'Unknown'}`);
            
        } catch (error) {
            console.error('Error saving victim:', error);
        }
    }
    
    logAccess(victim) {
        const logFile = path.join(this.logsDir, `access_${new Date().toISOString().split('T')[0]}.log`);
        const logEntry = JSON.stringify({
            timestamp: victim.timestamp,
            id: victim.id,
            ip: victim.ip,
            url: victim.url,
            country: victim.geo.country,
            device: victim.device.browser
        }) + '\n';
        
        fs.appendFileSync(logFile, logEntry, 'utf8');
    }
    
    sendTelegramAlert(victim) {
        const TelegramBot = require('node-telegram-bot-api');
        const token = process.env.TELEGRAM_BOT_TOKEN;
        const chatId = process.env.TELEGRAM_CHAT_ID;
        
        if (!token || !chatId) return;
        
        try {
            const bot = new TelegramBot(token);
            const time = new Date(victim.timestamp).toLocaleString();
            
            const message = `🚨 *NEW VISITOR TRACKED*\n\n` +
                           `🆔 *ID:* \`${victim.id}\`\n` +
                           `🌐 *IP:* \`${victim.ip}\`\n` +
                           `🌍 *Country:* ${victim.geo.country || 'Unknown'}\n` +
                           `🏙️ *City:* ${victim.geo.city || 'Unknown'}\n` +
                           `🖥️ *Browser:* ${victim.device.browser} ${victim.device.version}\n` +
                           `💻 *OS:* ${victim.device.os}\n` +
                           `📱 *Device:* ${victim.device.isMobile ? 'Mobile' : victim.device.isTablet ? 'Tablet' : 'Desktop'}\n` +
                           `🔗 *URL:* ${victim.url}\n` +
                           `🕐 *Time:* ${time}\n\n` +
                           `📊 Total tracked: ${this.getVictimCount()}`;
            
            bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
            
        } catch (error) {
            console.error('Telegram alert error:', error);
        }
    }
    
    getVictimCount() {
        try {
            if (fs.existsSync(this.victimsFile)) {
                const data = fs.readFileSync(this.victimsFile, 'utf8');
                const victims = JSON.parse(data);
                return victims.length;
            }
        } catch (error) {
            console.error('Error counting victims:', error);
        }
        return 0;
    }
    
    // Get all victims
    getAllVictims() {
        try {
            if (fs.existsSync(this.victimsFile)) {
                const data = fs.readFileSync(this.victimsFile, 'utf8');
                return JSON.parse(data);
            }
        } catch (error) {
            console.error('Error getting victims:', error);
        }
        return [];
    }
    
    // Get victim by ID
    getVictimById(id) {
        const victims = this.getAllVictims();
        return victims.find(v => v.id === id);
    }
    
    // Update victim with additional data (like location, photo)
    updateVictim(id, data) {
        try {
            const victims = this.getAllVictims();
            const index = victims.findIndex(v => v.id === id);
            
            if (index !== -1) {
                victims[index] = { ...victims[index], ...data };
                fs.writeFileSync(this.victimsFile, JSON.stringify(victims, null, 2));
                return true;
            }
        } catch (error) {
            console.error('Error updating victim:', error);
        }
        return false;
    }
    
    // Search victims
    searchVictims(query) {
        const victims = this.getAllVictims();
        return victims.filter(victim => {
            return Object.values(victim).some(value => 
                String(value).toLowerCase().includes(query.toLowerCase())
            );
        });
    }
}

module.exports = new Tracker();
