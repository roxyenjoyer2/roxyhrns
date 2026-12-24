-- Writes avatar/frames.json from the open sprite. Run it through avatar/build.sh.
-- Each tag becomes an animation. Every pixel is one letter, "." is transparent.
local letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
local sprite = app.sprite
local colors, count, palette = {}, 0, {}

local function letter(pixel)
	if app.pixelColor.rgbaA(pixel) < 128 then return "." end
	local hex = string.format("#%02x%02x%02x", app.pixelColor.rgbaR(pixel), app.pixelColor.rgbaG(pixel), app.pixelColor.rgbaB(pixel))
	if not colors[hex] then
		count = count + 1
		if count > #letters then error("Too many colours: the limit is " .. #letters) end
		colors[hex] = letters:sub(count, count)
		palette[#palette + 1] = string.format('\t\t"%s": "%s"', colors[hex], hex)
	end
	return colors[hex]
end

local animations = {}
for _, tag in ipairs(sprite.tags) do
	local frames = {}
	for n = tag.fromFrame.frameNumber, tag.toFrame.frameNumber do
		local image = Image(sprite.width, sprite.height, ColorMode.RGB)
		image:drawSprite(sprite, n)
		local rows = {}
		for y = 0, sprite.height - 1 do
			local row = {}
			for x = 0, sprite.width - 1 do row[#row + 1] = letter(image:getPixel(x, y)) end
			rows[#rows + 1] = '\t\t\t\t"' .. table.concat(row) .. '"'
		end
		local ms = math.floor(sprite.frames[n].duration * 1000 + 0.5)
		frames[#frames + 1] = string.format('\t\t\t{ "ms": %d, "rows": [\n%s\n\t\t\t] }', ms, table.concat(rows, ",\n"))
	end
	animations[#animations + 1] = string.format('\t\t"%s": [\n%s\n\t\t]', tag.name, table.concat(frames, ",\n"))
end

local file = assert(io.open(app.params.out, "w"))
file:write('{\n\t"palette": {\n', table.concat(palette, ",\n"), '\n\t},\n\t"animations": {\n', table.concat(animations, ",\n"), "\n\t}\n}\n")
file:close()
