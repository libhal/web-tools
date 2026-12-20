// Copyright 2026 Khalil Estell and the libhal contributors
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//      http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// Robots to start from: rough starting points, not measured robots
const PRESETS = {
  "Small robot": {
    mass: 1,
    mass_unit: "kg",
    motors: 4,
    wheel_diameter: 60,
    wheel_diameter_unit: "mm",
    velocity: 2,
    velocity_unit: "m/s",
    incline: 20,
    acceleration: 0.2,
    acceleration_unit: "m/s²",
    efficiency: 85,
    surface: "Hard floor",
    driven_weight: 100,
  },
  "RC car": {
    mass: 2,
    mass_unit: "kg",
    motors: 1,
    wheel_diameter: 100,
    wheel_diameter_unit: "mm",
    velocity: 10,
    velocity_unit: "m/s",
    incline: 10,
    acceleration: 3,
    acceleration_unit: "m/s²",
    efficiency: 85,
    surface: "Hard floor",
    driven_weight: 100,
  },
  "Indoor robot with casters": {
    mass: 10,
    mass_unit: "kg",
    motors: 2,
    wheel_diameter: 150,
    wheel_diameter_unit: "mm",
    velocity: 1,
    velocity_unit: "m/s",
    incline: 5,
    acceleration: 0.5,
    acceleration_unit: "m/s²",
    efficiency: 85,
    surface: "Hard floor",
    driven_weight: 70,
  },
  // The rules allow 50 kg, plus up to 5 kg that it carries, and say to expect
  // gravel and steep slopes. This is walking speed, on about the steepest
  // incline that gravel has grip for. It can climb slower than that.
  // https://urc.marssociety.org/home/requirements-guidelines
  // The center of mass and wheelbase are guesses.
  "URC Mars rover": {
    mass: 55,
    mass_unit: "kg",
    motors: 4,
    wheel_diameter: 1,
    wheel_diameter_unit: "ft",
    velocity: 1.4,
    velocity_unit: "m/s",
    incline: 27,
    acceleration: 0.2,
    acceleration_unit: "m/s²",
    efficiency: 85,
    surface: "Packed gravel",
    driven_weight: 100,
    mass_height: 35,
    mass_height_unit: "cm",
    wheelbase: 80,
    wheelbase_unit: "cm",
    climb_speed: 0.7,
    climb_speed_unit: "m/s",
  },
};
