# Drive Motor Sizer

Works out how strong and fast a wheeled robot's motors need to be, from its
mass, wheels and how it should move. It's meant to replace RobotShop's
[Drive Motor Sizing Tool](https://community.robotshop.com/blog/show/drive-motor-sizing-tool),
and starts from the same formulas. It also counts rolling resistance and weight
shift, warns when the robot would slip or tip over, checks a motor's ratings,
and saves and shares a robot.

- `sizer.js`: the units, surfaces and formulas
- `presets.js`: robots to start from
- `page.js`: the inputs, results, links and files

## Links and files

Both hold the same JSON: the name and value of every field of the form, and
`"tool": "drive-motor-sizer"`. Results aren't in it, since the page works them
out again.

A file is that JSON. A link has it after the `#`, compressed with zlib's
deflate, in base64 with `-` and `_` for `+` and `/`, and without the `=` at the
end. Browsers don't send that part of a link to the server.

Old links and files should keep working. When adding a field, give it a default
in `restore()` for links and files that don't have it, and don't rename fields
or units.
