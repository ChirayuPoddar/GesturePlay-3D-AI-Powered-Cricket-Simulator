export function createDOMElements(ui, onToggleMode) {
    // 1. Create a container for the persistent Scoreboard (Bottom TV Style)
    ui.scoreContainer = document.createElement("div");
    ui.scoreContainer.style.position = "absolute";
    ui.scoreContainer.style.bottom = "0";
    ui.scoreContainer.style.left = "0";
    ui.scoreContainer.style.width = "100%";
    ui.scoreContainer.style.height = "75px";
    ui.scoreContainer.style.background = "linear-gradient(to right, #001233 0%, #002855 50%, #001233 100%)";
    ui.scoreContainer.style.color = "#ffffff";
    ui.scoreContainer.style.fontFamily = "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif";
    ui.scoreContainer.style.borderTop = "4px solid #FFD700";
    ui.scoreContainer.style.boxShadow = "0 -4px 15px rgba(0,0,0,0.5)";
    ui.scoreContainer.style.pointerEvents = "none";
    ui.scoreContainer.style.zIndex = "1000";
    ui.scoreContainer.style.display = "flex";
    ui.scoreContainer.style.alignItems = "center";
    ui.scoreContainer.style.padding = "0";
    ui.scoreContainer.style.boxSizing = "border-box";
    document.body.appendChild(ui.scoreContainer);

    // 2. Create a stats container (we will hide this or integrate it later, let's hide it for TV style)
    ui.statsContainer = document.createElement("div");
    ui.statsContainer.style.position = "absolute";
    ui.statsContainer.style.bottom = "20px";
    ui.statsContainer.style.left = "20px";
    ui.statsContainer.style.padding = "15px 25px";
    ui.statsContainer.style.background = "rgba(10, 20, 40, 0.95)";
    ui.statsContainer.style.color = "#ffffff";
    ui.statsContainer.style.fontFamily = "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif";
    ui.statsContainer.style.fontSize = "14px";
    ui.statsContainer.style.borderRadius = "8px";
    ui.statsContainer.style.borderLeft = "6px solid #FFD700";
    ui.statsContainer.style.boxShadow = "0 4px 15px rgba(0,0,0,0.3)";
    ui.statsContainer.style.pointerEvents = "none";
    ui.statsContainer.style.zIndex = "1000";
    ui.statsContainer.style.display = "none";
    document.body.appendChild(ui.statsContainer);

    // 3. Create a hidden center overlay container for major announcements
    ui.alertContainer = document.createElement("div");
    ui.alertContainer.style.position = "absolute";
    ui.alertContainer.style.top = "30%";
    ui.alertContainer.style.left = "50%";
    ui.alertContainer.style.transform = "translate(-50%, -50%)";
    ui.alertContainer.style.fontFamily = "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif";
    ui.alertContainer.style.fontSize = "64px";
    ui.alertContainer.style.fontWeight = "900";
    ui.alertContainer.style.textAlign = "center";
    ui.alertContainer.style.textShadow = "0 0 20px rgba(0,0,0,0.6)";
    ui.alertContainer.style.opacity = "0";
    ui.alertContainer.style.transition = "opacity 0.2s ease-in-out, transform 0.2s ease-in-out";
    ui.alertContainer.style.pointerEvents = "none";
    ui.alertContainer.style.zIndex = "1001";
    document.body.appendChild(ui.alertContainer);

    // 4. Create Batting Scorecard Container (Side Panel)
    ui.battingScorecardContainer = document.createElement("div");
    ui.battingScorecardContainer.style.position = "absolute";
    ui.battingScorecardContainer.style.top = "100px";
    ui.battingScorecardContainer.style.right = "20px";
    ui.battingScorecardContainer.style.width = "300px";
    ui.battingScorecardContainer.style.padding = "15px";
    ui.battingScorecardContainer.style.background = "rgba(0, 18, 51, 0.85)";
    ui.battingScorecardContainer.style.backdropFilter = "blur(10px)";
    ui.battingScorecardContainer.style.color = "#ffffff";
    ui.battingScorecardContainer.style.fontFamily = "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif";
    ui.battingScorecardContainer.style.borderRadius = "8px";
    ui.battingScorecardContainer.style.borderTop = "4px solid #FFD700";
    ui.battingScorecardContainer.style.boxShadow = "0 4px 15px rgba(0,0,0,0.5)";
    ui.battingScorecardContainer.style.pointerEvents = "none";
    ui.battingScorecardContainer.style.zIndex = "999";
    document.body.appendChild(ui.battingScorecardContainer);

    // 5. Create Wicket Notification Container
    ui.wicketNotificationContainer = document.createElement("div");
    ui.wicketNotificationContainer.style.position = "absolute";
    ui.wicketNotificationContainer.style.top = "40%";
    ui.wicketNotificationContainer.style.left = "50%";
    ui.wicketNotificationContainer.style.transform = "translate(-50%, -50%)";
    ui.wicketNotificationContainer.style.fontFamily = "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif";
    ui.wicketNotificationContainer.style.fontWeight = "900";
    ui.wicketNotificationContainer.style.textAlign = "center";
    ui.wicketNotificationContainer.style.textShadow = "0 0 20px rgba(0,0,0,0.8)";
    ui.wicketNotificationContainer.style.background = "rgba(0,0,0,0.7)";
    ui.wicketNotificationContainer.style.padding = "30px 50px";
    ui.wicketNotificationContainer.style.borderRadius = "15px";
    ui.wicketNotificationContainer.style.border = "2px solid #ff3333";
    ui.wicketNotificationContainer.style.opacity = "0";
    ui.wicketNotificationContainer.style.transition = "opacity 0.3s ease-in-out, transform 0.3s ease-in-out";
    ui.wicketNotificationContainer.style.pointerEvents = "none";
    ui.wicketNotificationContainer.style.zIndex = "1002";
    document.body.appendChild(ui.wicketNotificationContainer);

    // Style helper for fade-in animation
    const style = document.createElement("style");
    style.innerHTML = `
        @keyframes modalFadeIn {
            from { opacity: 0; transform: scale(0.9); }
            to { opacity: 1; transform: scale(1.0); }
        }
    `;
    document.head.appendChild(style);

    // Over summary overlay container
    ui.overSummaryContainer = document.createElement("div");
    ui.overSummaryContainer.id = "overSummaryModal";
    ui.overSummaryContainer.style.position = "absolute";
    ui.overSummaryContainer.style.top = "0";
    ui.overSummaryContainer.style.left = "0";
    ui.overSummaryContainer.style.width = "100%";
    ui.overSummaryContainer.style.height = "100%";
    ui.overSummaryContainer.style.background = "rgba(5, 10, 25, 0.88)";
    ui.overSummaryContainer.style.backdropFilter = "blur(8px)";
    ui.overSummaryContainer.style.display = "none";
    ui.overSummaryContainer.style.justifyContent = "center";
    ui.overSummaryContainer.style.alignItems = "center";
    ui.overSummaryContainer.style.zIndex = "2000";
    document.body.appendChild(ui.overSummaryContainer);

    // 4. Create the Timing Meter fullscreen overlay modal
    ui.timingMeterContainer = document.createElement("div");
    ui.timingMeterContainer.id = "timingMeterContainer";
    ui.timingMeterContainer.style.cssText = `
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background: rgba(5, 10, 25, 0.6);
        backdrop-filter: blur(5px);
        display: none;
        justify-content: center;
        align-items: center;
        z-index: 1999;
        pointer-events: none;
        user-select: none;
    `;
    document.body.appendChild(ui.timingMeterContainer);
}
