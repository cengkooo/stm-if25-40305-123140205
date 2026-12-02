// Foundation module for real-time respiratory waveform Canvas2D chart (full features in Phase 4) // Describes module role

export class SignalChart { // Exports lightweight Canvas2D waveform plotter class
  constructor(canvasElement) { // Stores chart canvas reference and rendering context
    this.canvas = canvasElement; // Assigns DOM canvas element for signal graph
    this.ctx = canvasElement.getContext('2d'); // Acquires 2D drawing context
    this.mode = 'filtered'; // Sets default display mode ('filtered', 'raw', or 'both')
  } // Ends constructor

  setMode(mode) { // Updates signal visibility mode for raw vs filtered comparison
    this.mode = mode; // Stores selected waveform mode
  } // Ends setMode

  renderPlaceholder(message) { // Draws empty grid and informational message before tracking data arrives
    const { width, height } = this.canvas; // Reads current canvas pixel dimensions
    const ctx = this.ctx; // Creates shorthand reference to 2D context
    ctx.clearRect(0, 0, width, height); // Clears previous canvas frame
    ctx.fillStyle = '#0f172a'; // Fills dark slate chart background
    ctx.fillRect(0, 0, width, height); // Paints chart canvas area
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)'; // Sets subtle grid line color
    ctx.lineWidth = 1; // Sets 1px grid stroke width
    for (let i = 1; i < 4; i += 1) { // Draws horizontal reference grid lines
      const y = (height / 4) * i; // Computes grid row y position
      ctx.beginPath(); // Starts horizontal line path
      ctx.moveTo(0, y); // Moves cursor to left edge
      ctx.lineTo(width, y); // Draws line to right edge
      ctx.stroke(); // Strokes grid line
    } // Ends grid loop
    ctx.fillStyle = '#94a3b8'; // Sets muted slate text color
    ctx.font = '13px system-ui, sans-serif'; // Sets placeholder message font
    ctx.textAlign = 'center'; // Centers text horizontally
    ctx.fillText(message, width / 2, height / 2); // Renders status message at chart center
  } // Ends renderPlaceholder
} // Ends SignalChart class
